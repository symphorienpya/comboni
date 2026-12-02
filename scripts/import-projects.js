require('dotenv').config();

const fs = require('fs/promises');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const expectedProjectCount = 54;
const headers = [
  'Project Title',
  'Country',
  'Location',
  'Project Category',
  'Status',
  'Target Group',
  'Estimated Budget',
  'Funders or Donors',
  'Project Summary',
  'Source'
];

function parseRow(line, lineNumber) {
  const fields = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ';' && !quoted) {
      fields.push(field);
      field = '';
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error(`Unclosed quoted field on project-data line ${lineNumber}.`);
  fields.push(field);
  if (fields.length !== headers.length) {
    throw new Error(`Project-data line ${lineNumber} has ${fields.length} fields; expected ${headers.length}.`);
  }
  return fields.map((value) => value.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim());
}

function mapSector(category) {
  const value = category.toLowerCase();
  if (/health/.test(value)) return 'health';
  if (/environment|climate/.test(value)) return 'environment & climate';
  if (/pastoral/.test(value)) return 'pastoral & formation';
  if (/education|school|training|vocational/.test(value)) return 'education';
  if (/youth/.test(value)) return 'youth & children';
  if (/infrastructure|construction/.test(value)) return 'infrastructure & construction';
  if (/enterprise|income|business/.test(value)) return 'livelihoods & entrepreneurship';
  return 'livelihoods & entrepreneurship';
}

function mapPrimaryCategory(category) {
  const value = category.toLowerCase();
  if (/pastoral/.test(value)) return 'Pastoral';
  if (/emergency|humanitarian/.test(value)) return 'Emergency';
  if (/charity/.test(value)) return 'Charity';
  return 'Development';
}

function mapStage(status) {
  const value = status.toLowerCase();
  if (value.includes('ongoing')) return 'Active';
  if (/completed|finalized/.test(value)) return 'Completed';
  if (value.includes('planned')) return 'Concept';
  if (value.includes('idea')) return 'Idea';
  return 'Under evaluation';
}

function parseUsdBudget(value) {
  if (!/\b(?:USD|dollars?)\b/i.test(value)) return null;
  const numericText = value.match(/\d[\d.,\s]*/)?.[0]?.trim();
  if (!numericText) return null;

  let normalized;
  if (/[.,]\d{1,2}$/.test(numericText)) {
    const decimalIndex = Math.max(numericText.lastIndexOf('.'), numericText.lastIndexOf(','));
    const whole = numericText.slice(0, decimalIndex).replace(/\D/g, '');
    const fraction = numericText.slice(decimalIndex + 1).replace(/\D/g, '');
    normalized = `${whole}.${fraction}`;
  } else {
    normalized = numericText.replace(/\D/g, '');
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function mapProject(row, index) {
  const project = Object.fromEntries(headers.map((header, fieldIndex) => [header, row[fieldIndex]]));
  if (!project['Project Title'] || !project.Country || !project['Project Category']) {
    throw new Error(`Project row ${index + 1} is missing its title, country, or category.`);
  }

  const sourceKey = `supplied-project-list-${String(index + 1).padStart(3, '0')}`;
  return {
    source_key: sourceKey,
    title: project['Project Title'],
    description: project['Project Summary'],
    country: project.Country === 'Chad Zambia Kenya' ? 'Chad, Zambia, Kenya' : project.Country,
    community_or_province: project.Location || null,
    sector: mapSector(project['Project Category']),
    primary_category: mapPrimaryCategory(project['Project Category']),
    church_preference: 'Any',
    budget_usd: parseUsdBudget(project['Estimated Budget']),
    stage: mapStage(project.Status),
    source_project_category: project['Project Category'],
    source_status: project.Status,
    target_group: project['Target Group'] || null,
    estimated_budget_text: project['Estimated Budget'] || null,
    funders_or_donors: project['Funders or Donors'] || null,
    source_reference: project.Source || null
  };
}

async function loadProjects() {
  const dataPath = path.join(__dirname, 'project-import-data.csv');
  const contents = await fs.readFile(dataPath, 'utf8');
  const lines = contents.split(/\r?\n/).filter((line) => line.trim());
  const actualHeaders = parseRow(lines[0] || '', 1);
  if (JSON.stringify(actualHeaders) !== JSON.stringify(headers)) {
    throw new Error('The project-data header does not match the expected columns.');
  }

  const projects = lines.slice(1).map((line, index) => mapProject(parseRow(line, index + 2), index));
  if (projects.length !== expectedProjectCount) {
    throw new Error(`Expected ${expectedProjectCount} projects; found ${projects.length}.`);
  }
  if (new Set(projects.map((project) => project.source_key)).size !== projects.length) {
    throw new Error('The project list contains duplicate source keys.');
  }
  return projects;
}

async function importProjects(projects) {
  const isConfiguredValue = (value) => Boolean(value?.trim())
    && !/your-project|your-supabase|^your-|replace-this|replace-with|<[^>]+>/i.test(value);
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!isConfiguredValue(supabaseUrl) || !isConfiguredValue(serviceRoleKey)) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env before importing.');
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: admins, error: adminError } = await client.from('profiles')
    .select('id')
    .eq('role', 'admin')
    .eq('is_active', true)
    .limit(1);
  if (adminError) throw new Error(`Unable to find an active admin profile: ${adminError.message}`);
  if (!admins?.length) throw new Error('No active admin profile is available to own the imported drafts.');

  const records = projects.map((project) => ({
    ...project,
    created_by: admins[0].id,
    is_published: false
  }));
  const { error } = await client.from('project_ideas').upsert(records, {
    onConflict: 'source_key',
    ignoreDuplicates: true
  });
  if (error) {
    throw new Error(`Unable to import projects. Apply the updated Supabase schema first: ${error.message}`);
  }

  const keys = projects.map((project) => project.source_key);
  const { data: imported, error: verifyError } = await client.from('project_ideas')
    .select('source_key')
    .in('source_key', keys);
  if (verifyError) throw new Error(`Projects were submitted, but verification failed: ${verifyError.message}`);
  if (imported?.length !== expectedProjectCount) {
    throw new Error(`Expected to verify ${expectedProjectCount} imported projects; found ${imported?.length || 0}.`);
  }
  console.log(`Verified ${imported.length} projects in Supabase. All are unpublished admin drafts.`);
}

async function main() {
  const projects = await loadProjects();
  const apply = process.argv.includes('--apply');
  const unknownArguments = process.argv.slice(2).filter((argument) => argument !== '--apply');
  if (unknownArguments.length) throw new Error(`Unknown option: ${unknownArguments[0]}`);

  const usdBudgets = projects.filter((project) => project.budget_usd !== null).length;
  console.log(`Validated ${projects.length} projects; ${usdBudgets} have explicit USD budgets.`);
  console.log('Original status, category, target group, budget text, funders, and source are preserved.');
  if (!apply) {
    console.log('Dry run only. Re-run with --apply to import as unpublished admin drafts.');
    return;
  }
  await importProjects(projects);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
