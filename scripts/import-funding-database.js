require('dotenv').config();

const fs = require('fs/promises');
const { createClient } = require('@supabase/supabase-js');

const expectedMasterRows = 279;
const expectedExcludedRows = 84;
const expectedPlatformRows = 15;
const sourceFolder = 'Dropbox › Development Office › Funding Opportunity';
const sourceInventory = [
  ['file-01', 'Funding Database.xlsx', '104 funders with full profiles (pastoral, development, charity, emergency), 36 fellowships, 14 search platforms', 133],
  ['file-02', 'V1. Funding Opportunities Database .xlsx', '58 opportunities with deadlines, eligibility and fit (Oct 2026)', 57],
  ['file-03', 'ODS Aligned Opportunities Database v2.xlsx', '103 aligned + 46 not-aligned opportunities incl. Egypt / Sudan / Italy refugee-project funders', 102],
  ['file-04', 'Black Fox Global _ Open Source _ Fellowship and Awards v2.xlsx', '126 fellowships and awards (already screened inside ODS v2)', 79],
  ['file-05', 'UK Funding Database Comboni .xlsx', '20 UK-linked funders scored for Comboni / CASE / IST', 5],
  ['file-06', 'Funding Opportunities Similar to Beit Trust.xlsx', '17 infrastructure / school / health funders similar to Beit Trust', 17],
  ['file-07', 'Philanthropic Funders Africa ODS.docx', 'Family and faith-based philanthropies (Imago Dei peers), access routes', 25],
  ['file-08', 'Funding_Opportunities_Brief_November_2026.docx', 'WomenStrong, Cities Deliver, Atlassian, funder signals', 5],
  ['file-09', 'Opportunities 13.11.26.docx', 'IREX, Obama Leaders, EJN, Global Thinkers Forum, Wageningen, Box', 8],
  ['file-10', 'Opportunities Alignment.docx', 'Fellowships & awards grouped by fit for CASE', 36],
  ['file-11', 'Finding Organisations.docx', 'Search platforms, DRK, Böll, SEWF newsletter opportunities', 20],
  ['file-12', 'Church Funding organisation.docx', 'Loyola, Raskob, Koch, St Peter Claver, ACN, Third World Development Fund', 5],
  ['file-13', 'Catalyst Funding Organisation.. Family philantrophy.docx', 'Imago Dei Fund, Blood:Water', 2],
  ['file-14', 'Funding Opportunities 221026.docx', '22 links (all covered in V1 register)', 21],
  ['file-15', 'UK funding organisations.docx', '45 UK links (mostly UK-local; listed in Not Aligned)', 1],
  ['web-check-2026-11-19', 'Web check 19 Nov 2026', 'Updates for 6 high-potential prizes/fellowships', 6, 'web_check']
].map(([source_key, source_name, contribution, merged_record_count, source_type]) => ({
  source_key,
  source_type: source_type || 'file',
  source_name,
  source_folder: source_type ? null : sourceFolder,
  contribution,
  merged_record_count,
  updated_at: new Date().toISOString()
}));
const themeColumns = [
  ['Social enterprise', 'Social enterprise'],
  ['Youth empower-ment', 'Youth empowerment'],
  ['Schools & construc-tion', 'Schools & construction'],
  ['Refugees', 'Refugees & displaced'],
  ['Health', 'Health'],
  ['Radio & media', 'Radio, media & communication'],
  ['Pastoral', 'Pastoral work'],
  ['Environ-ment & climate', 'Environment & climate'],
  ['Vocational school', 'Vocational & technical training'],
  ['Urban poverty', 'Urban poverty & livelihoods'],
  ['Social innova-tion', 'Social innovation'],
  ['Leader-ship & formation', 'Leadership & formation'],
  ['Digital literacy', 'Digital literacy & technology']
];

function findHeader(lines, predicate, label) {
  const index = lines.findIndex(predicate);
  if (index < 0) throw new Error(`Could not find the ${label} table header.`);
  return index;
}

function parseMasterRows(lines, headerIndex) {
  const headers = lines[headerIndex].split('\t').map((header) => header.trim());
  const sectionEnd = lines.findIndex((line, index) =>
    index > headerIndex && line.startsWith('Deadline calendar'));
  if (sectionEnd < 0) throw new Error('Could not find the end of the master records table.');

  const groupedRows = [];
  let current = [];
  for (const line of lines.slice(headerIndex + 1, sectionEnd)) {
    if (/^CF\d+\t/.test(line)) {
      if (current.length) groupedRows.push(current);
      current = [line];
    } else if (current.length && line.trim()) {
      current.push(line);
    }
  }
  if (current.length) groupedRows.push(current);

  const rows = groupedRows.map((group) => {
    const values = group.join('\n').split('\t');
    if (values.length !== headers.length) {
      throw new Error(`Master record ${values[0]} has ${values.length} values; expected ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, index) => [header, values[index].trim()]));
  });
  if (rows.length !== expectedMasterRows) {
    throw new Error(`Expected ${expectedMasterRows} master records; found ${rows.length}.`);
  }
  if (new Set(rows.map((row) => row.ID)).size !== rows.length) {
    throw new Error('The master list contains duplicate record IDs.');
  }
  return rows;
}

function parseReferenceRows(lines, headerIndex, endIndex, expectedColumns, expectedRows, label) {
  const headers = lines[headerIndex].split('\t').map((header) => header.trim());
  const groupedRows = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const values = current.join('\n').split('\t');
    if (values.length !== expectedColumns) {
      throw new Error(`${label} entry has ${values.length} values; expected ${expectedColumns}.`);
    }
    groupedRows.push(Object.fromEntries(headers.map((header, index) => [header, values[index].trim()])));
    current = [];
  };

  for (const line of lines.slice(headerIndex + 1, endIndex)) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const firstValue = line.split('\t', 1)[0].trim();
    if (firstValue && line.split('\t').length === expectedColumns) {
      flush();
      current = [line];
    } else if (current.length) {
      current.push(line);
    } else {
      throw new Error(`Unexpected content in the ${label} table.`);
    }
  }
  flush();
  if (groupedRows.length !== expectedRows) {
    throw new Error(`Expected ${expectedRows} ${label} entries; found ${groupedRows.length}.`);
  }
  return groupedRows;
}

function nullableText(value) {
  const text = String(value || '').trim();
  return text || null;
}

function integerValue(value) {
  const text = String(value || '').trim();
  return /^-?\d+$/.test(text) ? Number(text) : null;
}

function parseDeadline(value) {
  const match = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(String(value || '').trim());
  if (!match) return null;
  const date = new Date(`${match[2]} ${match[1]}, ${match[3]} UTC`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function normalizeWebsite(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function mapMasterRecord(row) {
  if (!row.ID || !row['Funder / opportunity'] || !row['Record type']) {
    throw new Error('A master record is missing its ID, name, or record type.');
  }
  const rawType = row['Record type'];
  const type = rawType.toLowerCase();
  const recordType = /search platform/.test(type)
    ? 'Search platform'
    : /\bfunder\b|\bgrant\b|funding|investment/.test(type)
      ? 'Funder'
      : 'Fellowship / Award';
  const primaryCategory = /pastoral/.test(type)
    ? 'Pastoral'
    : /emergency|humanitarian/.test(type)
      ? 'Emergency'
      : /charity/.test(type)
        ? 'Charity'
        : 'Development';
  const themes = themeColumns
    .filter(([column]) => /[✓✔]/.test(row[column] || ''))
    .map(([, theme]) => theme);
  const bestLead = row['Best Comboni lead'] || '';
  const sourceStatus = row['Status at 19 Nov 2026'] || '';
  const status = /^closed/i.test(sourceStatus)
    ? 'Closed'
    : /^(open|rolling)/i.test(sourceStatus)
      ? 'Active'
      : 'To verify';
  const churchStatus = row['Church / non-church'];
  if (!['Church / faith-based', 'Non-church'].includes(churchStatus)) {
    throw new Error(`Record ${row.ID} has unsupported church status "${churchStatus}".`);
  }

  return {
    id: row.ID,
    name: row['Funder / opportunity'],
    record_type: recordType,
    source_record_type: rawType,
    church_status: churchStatus,
    organisation_type: nullableText(row['Organisation (if different)']),
    headquarters: nullableText(row.Headquarters),
    primary_category: primaryCategory,
    also_funds: nullableText(row['Activities & projects they fund']),
    comboni_projects: /\bcomboni\b/i.test(bestLead),
    case_relevant: /\bCASE\b/i.test(bestLead),
    ist_relevant: /\bIST\b/i.test(bestLead),
    fit: ['High', 'Medium', 'Low'].includes(row['Potential for Comboni'])
      ? row['Potential for Comboni']
      : null,
    potential_score: integerValue(row['Potential score (0–100)']),
    number_of_themes: integerValue(row['No. of themes']) ?? themes.length,
    priority_themes: themes,
    sectors: themes,
    description: nullableText(row['Description of the organisation']),
    grant_amounts: nullableText(row['Amount / grant size']),
    funding_priorities: nullableText(row['Activities & projects they fund']),
    requirements_eligibility: nullableText(row['Who can apply (eligibility & exclusions)']),
    application_procedure: nullableText(row['How to apply']),
    deadlines_cycle: nullableText(row['When to apply / cycle']),
    next_deadline: parseDeadline(row['Next deadline']),
    source_deadline: nullableText(row['Next deadline']),
    days_left: integerValue(row['Days left']),
    source_status: nullableText(sourceStatus),
    contacts: nullableText(row.Contact),
    website: normalizeWebsite(row.Website),
    most_relevant_for: nullableText(bestLead),
    best_comboni_lead: nullableText(bestLead),
    notes_tips: nullableText(row['ODS notes, fit & next step']),
    source: nullableText(row['Source files']),
    source_files: nullableText(row['Source files']),
    where_it_appears: 'Comboni Funding Database — Master list',
    countries_funded: nullableText(row['Countries / geography'])
      ? [row['Countries / geography']]
      : [],
    status,
    tags_check: 'Imported from supplied database snapshot; verify current details',
    updated_at: new Date().toISOString(),
    updated_by: null
  };
}

function mapReferenceRows(rows, entryType) {
  return rows.map((details, index) => ({
    reference_key: `${entryType}:${String(index + 1).padStart(3, '0')}`,
    entry_type: entryType,
    name: details['Funder / opportunity'] || details.Platform,
    details,
    source: details['Source file'] || details.Source || null,
    updated_at: new Date().toISOString()
  }));
}

async function upsertBatches(client, table, rows, conflictColumn) {
  for (let offset = 0; offset < rows.length; offset += 100) {
    const batch = rows.slice(offset, offset + 100);
    const { error } = await client.from(table).upsert(batch, { onConflict: conflictColumn });
    if (error) throw new Error(`Unable to import ${table}: ${error.message}`);
  }
}

async function verifyTargetSchema(client) {
  const [recordsResult, referencesResult, sourcesResult] = await Promise.all([
    client.from('records').select('source_record_type,source_status,potential_score,priority_themes').limit(0),
    client.from('funding_database_references').select('reference_key').limit(0),
    client.from('funding_database_sources').select('source_key').limit(0)
  ]);
  if (recordsResult.error || referencesResult.error || sourcesResult.error) {
    throw new Error('Apply the updated supabase/schema.sql in Supabase before importing this database.');
  }
}

async function verifySourceInventorySchema(client) {
  const { error } = await client.from('funding_database_sources').select('source_key').limit(0);
  if (error) {
    throw new Error('Apply the updated supabase/schema.sql in Supabase before importing source inventory.');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const sourcesOnly = args.includes('--sources-only');
  const sourcePath = args.find((argument) => !argument.startsWith('--'));
  if (sourcesOnly) {
    console.log(`Validated ${sourceInventory.length} source entries.`);
    if (dryRun) {
      console.log('Dry run complete; no database changes were made.');
      return;
    }

    const url = process.env.SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .env.');
    }
    const client = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    await verifySourceInventorySchema(client);
    await upsertBatches(client, 'funding_database_sources', sourceInventory, 'source_key');
    console.log('Source inventory import completed successfully.');
    return;
  }
  if (!sourcePath) throw new Error('Provide the path to the tab-separated funding database export.');

  const contents = (await fs.readFile(sourcePath, 'utf8')).replace(/^\uFEFF/, '');
  const lines = contents.split(/\r?\n/);
  const masterHeaderIndex = findHeader(
    lines,
    (line) => line.startsWith('ID\tFunder / opportunity\t'),
    'master records'
  );
  const excludedHeaderIndex = findHeader(
    lines,
    (line) => line.startsWith('Funder / opportunity\tReason not prioritised\t'),
    'excluded references'
  );
  const platformHeaderIndex = findHeader(
    lines,
    (line) => line.startsWith('Platform\tWhat it is\t'),
    'search platform'
  );
  const excludedSectionEnd = lines.findIndex((line, index) =>
    index > excludedHeaderIndex && line.startsWith('Funding search platforms & databases'));
  const platformSectionEnd = lines.findIndex((line, index) =>
    index > platformHeaderIndex && line.startsWith('Funding search platforms & databases'));
  const masterRows = parseMasterRows(lines, masterHeaderIndex);
  const excludedRows = parseReferenceRows(
    lines,
    excludedHeaderIndex,
    excludedSectionEnd < 0 ? platformHeaderIndex : excludedSectionEnd,
    5,
    expectedExcludedRows,
    'excluded reference'
  );
  const platformRows = parseReferenceRows(
    lines,
    platformHeaderIndex,
    platformSectionEnd < 0 ? lines.length : platformSectionEnd,
    6,
    expectedPlatformRows,
    'search platform'
  );
  const records = masterRows.map(mapMasterRecord);
  const references = [
    ...mapReferenceRows(excludedRows, 'excluded'),
    ...mapReferenceRows(platformRows, 'platform')
  ];

  console.log(`Validated ${records.length} master records, ${references.length} references (84 excluded, 15 platforms), and ${sourceInventory.length} source entries.`);
  if (dryRun) {
    console.log('Dry run complete; no database changes were made.');
    return;
  }

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .env.');
  }
  const client = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  await verifyTargetSchema(client);
  await upsertBatches(client, 'records', records, 'id');
  await upsertBatches(client, 'funding_database_references', references, 'reference_key');
  await upsertBatches(client, 'funding_database_sources', sourceInventory, 'source_key');
  console.log('Funding database import completed successfully.');
}

main().catch((error) => {
  console.error(`Funding database import failed: ${error.message}`);
  process.exitCode = 1;
});
