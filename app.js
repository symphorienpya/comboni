require('dotenv').config();

const express = require('express');
const session = require('express-session');
const { createClient } = require('@supabase/supabase-js');
const ExcelJS = require('exceljs');
const multer = require('multer');
const { randomUUID } = require('crypto');
const path = require('path');
const { Readable } = require('stream');

const app = express();
const port = process.env.PORT || 3000;
const isConfiguredValue = (value) => Boolean(value?.trim())
  && !/your-project|your-supabase|^your-|replace-this|replace-with|<[^>]+>/i.test(value);
const supabaseApiKey = [process.env.SUPABASE_ANON_KEY, process.env.PUBLIC_KEY].find(isConfiguredValue);
const supabaseReady = isConfiguredValue(process.env.SUPABASE_URL) && Boolean(supabaseApiKey);

// A short retry avoids turning a momentary DNS/socket failure into a failed
// sign-in. Authentication requests remain safe to retry because the first
// failed fetch never reached Supabase.
async function supabaseFetch(input, init) {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (!/fetch failed|network/i.test(error?.message || '')) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return fetch(input, init);
  }
}

function createSupabaseClient(apiKey) {
  return createClient(process.env.SUPABASE_URL, apiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: supabaseFetch }
  });
}

const supabase = supabaseReady ? createSupabaseClient(supabaseApiKey) : null;
const adminClient = supabaseReady && isConfiguredValue(process.env.SUPABASE_SERVICE_ROLE_KEY)
  ? createSupabaseClient(process.env.SUPABASE_SERVICE_ROLE_KEY)
  : null;

const RECORD_FIELDS = [
  'id', 'record_type', 'name', 'church_status', 'organisation_type', 'headquarters',
  'primary_category', 'also_funds', 'comboni_projects', 'case_relevant', 'ist_relevant',
  'fit', 'description', 'projects_funded', 'grant_amounts', 'funding_priorities',
  'requirements_eligibility', 'application_procedure', 'deadlines_cycle', 'next_deadline',
  'contacts', 'website', 'most_relevant_for', 'notes_tips', 'source', 'where_it_appears',
  'countries_funded', 'sectors', 'status', 'tags_check', 'source_record_type',
  'source_status', 'source_deadline', 'days_left', 'number_of_themes', 'potential_score',
  'priority_themes', 'best_comboni_lead', 'source_files'
];
const RECORD_TEXT_FIELDS = RECORD_FIELDS.filter((field) => ![
  'comboni_projects', 'case_relevant', 'ist_relevant', 'countries_funded', 'sectors',
  'days_left', 'number_of_themes', 'potential_score', 'priority_themes'
].includes(field));
const CATEGORIES = ['Pastoral', 'Development', 'Charity', 'Emergency'];
const RECORD_TYPES = ['Funder', 'Fellowship / Award', 'Search platform'];
const CHURCH_STATUSES = ['Church / faith-based', 'Non-church'];
const FITS = ['High', 'Medium', 'Low'];
const RECORD_STATUSES = ['Active', 'To verify', 'Closed'];
const PROJECT_STAGES = ['Idea', 'Concept', 'Under evaluation', 'Funded', 'Active', 'Completed'];
const CHURCH_PREFERENCES = ['Any', ...CHURCH_STATUSES];
const SECTORS = [
  'education', 'health', 'water & sanitation', 'agriculture & food security',
  'livelihoods & entrepreneurship', 'youth & children', 'women & gender',
  'peace/justice/human rights', 'emergency & humanitarian', 'pastoral & formation',
  'environment & climate', 'digital & innovation', 'infrastructure & construction',
  'research & networks', 'funding search tools'
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }
});
const PROFILE_AVATAR_BUCKET = 'profile-avatars';

function handleAvatarUpload(req, res, next) {
  avatarUpload.single('avatar')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Profile pictures must be 2 MB or smaller.' });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: 'Choose one profile picture to upload.' });
    }
    next(error);
  });
}

function getAvatarFormat(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF'
    && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  return null;
}

async function removeProfileAvatar(req, avatarPath, context) {
  try {
    const { error } = await db(req).storage.from(PROFILE_AVATAR_BUCKET).remove([avatarPath]);
    if (error) throw error;
  } catch (error) {
    console.error(`Unable to ${context}:`, error.message);
    return error.message;
  }
  return null;
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production.');
}
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  name: 'comboni.sid',
  secret: process.env.SESSION_SECRET || 'development-only-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 8
  }
}));

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function writeAuditEvent(actorId, action, entityType, entityId) {
  if (!adminClient) return 'Audit logging is unavailable because the service-role key is not configured.';
  try {
    const { error } = await adminClient.from('audit_logs').insert({
      actor_id: actorId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      details: {}
    });
    if (error) throw error;
  } catch (error) {
    console.error(`Unable to write ${entityType} audit event:`, error.message);
    return 'The action succeeded, but its audit entry could not be saved.';
  }
  return null;
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function respondUnauthenticated(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  return res.redirect('/login');
}

function requireSupabase(req, res, next) {
  if (!supabaseReady) {
    return res.status(503).json({ error: 'Supabase is not configured. Contact the administrator.' });
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.session.user || !req.session.accessToken || !req.session.refreshToken) {
    return respondUnauthenticated(req, res);
  }
  if (!supabaseReady) return res.status(503).send('Supabase is not configured.');

  const client = createSupabaseClient(supabaseApiKey);
  client.auth.setSession({
    access_token: req.session.accessToken,
    refresh_token: req.session.refreshToken
  }).then(async ({ data, error }) => {
    if (error || !data.session) {
      return req.session.destroy(() => respondUnauthenticated(req, res));
    }

    const { data: profile, error: profileError } = await client.from('profiles')
      .select('id,email,full_name,organization,country,timezone,notification_preferences,avatar_path,role,is_active,must_change_password')
      .eq('id', req.session.user.id)
      .maybeSingle();
    if (profileError) {
      console.error('Unable to verify member account:', profileError.message);
      return res.status(503).send('We could not verify your account. Please try again.');
    }
    if (!profile || !profile.is_active || !['admin', 'member', 'sponsor'].includes(profile.role)) {
      return req.session.destroy(() => {
        res.clearCookie('comboni.sid');
        res.status(403).send('This account is inactive or is not authorized to use this platform.');
      });
    }

    req.session.accessToken = data.session.access_token;
    req.session.refreshToken = data.session.refresh_token;
    req.session.user = profile;
    req.db = client;
    if (profile.must_change_password && req.path !== '/api/auth/change-password') {
      if (req.path.startsWith('/api/')) {
        return res.status(403).json({ error: 'You must change your temporary password before continuing.' });
      }
      return res.redirect('/login?password=change');
    }
    next();
  }).catch((error) => {
    console.error('Unable to restore authenticated session:', error.message);
    res.status(500).send('Unable to verify your session. Please try again.');
  });
}

function requireRole(...roles) {
  return (req, res, next) => requireUser(req, res, () => {
    if (!roles.includes(req.session.user.role)) {
      if (req.path.startsWith('/api/')) {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }
      return res.status(403).render('error', {
        user: req.session.user,
        message: 'You do not have permission to view this page.'
      });
    }
    next();
  });
}

function db(req) {
  return req.db || supabase;
}

function splitList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  return value.split(/[;|,]/).map((item) => item.trim()).filter(Boolean);
}

function parseBoolean(value, field) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false' || value === '' || value === undefined || value === null) return false;
  throw new Error(`${field} must be true or false.`);
}

function parseOptionalInteger(value, field, min, max) {
  if (value === '' || value === undefined || value === null) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${field} must be a whole number between ${min} and ${max}.`);
  }
  return parsed;
}

function splitThemeList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  return value.split(/[;|]/).map((item) => item.trim()).filter(Boolean);
}

function normalizeDate(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(`${text}T00:00:00Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? null : text;
  }
  const excelDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (excelDate) {
    const date = new Date(Date.UTC(Number(excelDate[3]), Number(excelDate[1]) - 1, Number(excelDate[2])));
    if (date.getUTCFullYear() === Number(excelDate[3])
        && date.getUTCMonth() === Number(excelDate[1]) - 1
        && date.getUTCDate() === Number(excelDate[2])) {
      return date.toISOString().slice(0, 10);
    }
  }
  return null;
}

function recordFromInput(input, actorId, idOverride) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Provide a funding record to save.');
  }
  const id = String(idOverride || input.id || '').trim();
  const name = String(input.name || '').trim();
  const recordType = String(input.record_type || '').trim();
  const churchStatus = String(input.church_status || '').trim();
  const category = String(input.primary_category || '').trim();
  const status = String(input.status || 'Active').trim();
  const fit = String(input.fit || '').trim();
  const deadline = normalizeDate(input.next_deadline);
  const daysLeft = parseOptionalInteger(input.days_left, 'days_left', -100000, 100000);
  const numberOfThemes = parseOptionalInteger(input.number_of_themes, 'number_of_themes', 0, 13);
  const potentialScore = parseOptionalInteger(input.potential_score, 'potential_score', 0, 100);
  if (!id || id.length > 100) throw new Error('Each record needs an ID of at most 100 characters.');
  if (!name) throw new Error(`Record ${id} is missing a name.`);
  if (!RECORD_TYPES.includes(recordType)) throw new Error(`Record ${id} has an invalid record_type.`);
  if (!CHURCH_STATUSES.includes(churchStatus)) throw new Error(`Record ${id} has an invalid church_status.`);
  if (!CATEGORIES.includes(category)) throw new Error(`Record ${id} has an invalid primary_category.`);
  if (fit && !FITS.includes(fit)) throw new Error(`Record ${id} has an invalid fit.`);
  if (!RECORD_STATUSES.includes(status)) throw new Error(`Record ${id} has an invalid status.`);
  if (input.next_deadline && !deadline) throw new Error(`Record ${id} has an invalid next_deadline.`);

  const website = String(input.website || '').trim();
  if (website) {
    let url;
    try { url = new URL(website); } catch { throw new Error(`Record ${id} has an invalid website URL.`); }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`Record ${id} website must use HTTP or HTTPS.`);
    }
  }

  const record = {
    id,
    name,
    record_type: recordType,
    church_status: churchStatus,
    primary_category: category,
    comboni_projects: parseBoolean(input.comboni_projects, 'comboni_projects'),
    case_relevant: parseBoolean(input.case_relevant, 'case_relevant'),
    ist_relevant: parseBoolean(input.ist_relevant, 'ist_relevant'),
    fit: fit || null,
    status,
    tags_check: String(input.tags_check === undefined ? 'Auto-filled - verify' : input.tags_check).trim(),
    countries_funded: splitList(input.countries_funded),
    sectors: splitList(input.sectors),
    priority_themes: splitThemeList(input.priority_themes),
    next_deadline: deadline,
    days_left: daysLeft,
    number_of_themes: numberOfThemes,
    potential_score: potentialScore,
    website: website || null,
    updated_at: new Date().toISOString(),
    updated_by: actorId
  };
  RECORD_TEXT_FIELDS.forEach((field) => {
    if (![
      'id', 'name', 'record_type', 'church_status', 'primary_category', 'fit', 'status',
      'tags_check', 'next_deadline', 'website', 'days_left', 'number_of_themes',
      'potential_score', 'priority_themes'
    ].includes(field)) {
      record[field] = String(input[field] || '').trim() || null;
    }
  });
  return record;
}

async function loadRecords(req) {
  const results = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db(req).from('records')
      .select('*')
      .order('name', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Unable to load funding records: ${error.message}`);
    results.push(...(data || []));
    if (!data || data.length < pageSize) return results;
  }
}

async function loadAuthUsers() {
  if (!adminClient) return [];
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Unable to load invitation status: ${error.message}`);
    users.push(...(data.users || []));
    if (!data.users || data.users.length < 1000) return users;
  }
}

async function loadFavouriteIds(req) {
  const { data, error } = await db(req).from('favourites')
    .select('record_id')
    .eq('user_id', req.session.user.id)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Unable to load favourites: ${error.message}`);
  return new Set((data || []).map((item) => item.record_id));
}

function projectPayload(input, isUpdate = false) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const title = text(body.title);
  const description = text(body.description);
  const country = text(body.country);
  const community = text(body.community_or_province);
  const sector = text(body.sector);
  const category = text(body.primary_category);
  const churchPreference = text(body.church_preference) || 'Any';

  if (!title || title.length > 200) throw new Error('Project title is required and must be 200 characters or fewer.');
  if (description.length > 5000) throw new Error('Project description must be 5,000 characters or fewer.');
  if (!country || country.length > 120) throw new Error('Enter a country with at most 120 characters.');
  if (community.length > 160) throw new Error('Community or province must be 160 characters or fewer.');
  if (!SECTORS.includes(sector)) throw new Error('Choose a valid project sector.');
  if (category && !CATEGORIES.includes(category)) throw new Error('Choose a valid project focus area.');
  if (!CHURCH_PREFERENCES.includes(churchPreference)) throw new Error('Choose a valid church preference.');

  const amount = (value, field) => {
    if (value === undefined || value === null || value === '') return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${field} must be a non-negative number.`);
    return parsed;
  };
  const project = {
    title,
    description,
    country,
    community_or_province: community || null,
    sector,
    primary_category: category || null,
    church_preference: churchPreference,
    budget_usd: amount(body.budget_usd, 'Budget')
  };

  if (isUpdate) {
    if (!PROJECT_STAGES.includes(body.stage)) throw new Error('Choose a valid project stage.');
    project.stage = body.stage;
    project.funding_secured_usd = amount(body.funding_secured_usd, 'Funding secured') ?? 0;
    const beneficiaries = amount(body.beneficiaries, 'Beneficiaries');
    if (beneficiaries !== null && !Number.isInteger(beneficiaries)) {
      throw new Error('Beneficiaries must be a whole number.');
    }
    project.beneficiaries = beneficiaries;
  }
  return project;
}

function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sponsorOpportunityPayload(input, organization) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const title = text(body.title);
  const country = text(body.country);
  const category = text(body.category);
  const opportunityType = text(body.opportunity_type);
  const budgetRange = text(body.budget_range);
  const description = text(body.description);
  const deadlineInput = text(body.deadline);
  const allowedTypes = ['Grant', 'Partnership', 'Fellowship', 'Award', 'Emergency support', 'Other'];
  const allowedCategories = ['Development', 'Education', 'Health', 'Pastoral', 'Emergency', 'Environment', 'Other'];

  if (title.length < 3 || title.length > 180) throw new Error('Opportunity title must be between 3 and 180 characters.');
  if (!organization || organization.length > 160) throw new Error('Set your organization in your sponsor profile before submitting an opportunity.');
  if (!country || country.length > 100) throw new Error('Enter a country or region with at most 100 characters.');
  if (!allowedCategories.includes(category)) throw new Error('Choose a valid funding category.');
  if (!allowedTypes.includes(opportunityType)) throw new Error('Choose a valid opportunity type.');
  if (budgetRange.length > 100) throw new Error('Funding range must be 100 characters or fewer.');
  if (description.length < 20 || description.length > 4000) {
    throw new Error('Opportunity details must be between 20 and 4,000 characters.');
  }
  if (deadlineInput && !isValidDateOnly(deadlineInput)) throw new Error('Enter a valid deadline.');
  return {
    title,
    organization,
    country,
    category,
    opportunity_type: opportunityType,
    budget_range: budgetRange,
    deadline: deadlineInput || null,
    description
  };
}

async function loadProjectBoard(req) {
  const [projectResult, applicationResult] = await Promise.all([
    db(req).from('project_ideas').select('*').order('created_at', { ascending: false }),
    db(req).from('project_applications').select('*').order('created_at', { ascending: false })
  ]);
  if (projectResult.error) throw new Error(`Unable to load project ideas: ${projectResult.error.message}`);
  if (applicationResult.error) throw new Error(`Unable to load project applications: ${applicationResult.error.message}`);

  const applications = applicationResult.data || [];
  let profilesById = new Map();
  if (req.session.user.role === 'admin' && applications.length) {
    const applicantIds = [...new Set(applications.map((application) => application.applicant_id))];
    const { data, error } = await db(req).from('profiles')
      .select('id,full_name,email,country')
      .in('id', applicantIds);
    if (error) throw new Error(`Unable to load project applicants: ${error.message}`);
    profilesById = new Map((data || []).map((profile) => [profile.id, profile]));
  }

  const projectById = new Map((projectResult.data || []).map((project) => [project.id, project]));
  const visibleApplications = applications.map((application) => ({
    ...application,
    project_title: projectById.get(application.project_id)?.title || 'Project',
    applicant: profilesById.get(application.applicant_id) || null
  }));
  const projects = (projectResult.data || []).map((project) => ({
    ...project,
    application: applications.find((application) =>
      application.project_id === project.id && application.applicant_id === req.session.user.id) || null,
    application_count: req.session.user.role === 'admin'
      ? applications.filter((application) => application.project_id === project.id).length
      : undefined
  }));
  return { projects, applications: visibleApplications };
}

async function loadConversationList(req) {
  if (!adminClient) throw new Error('Messaging requires the Supabase service-role key.');
  const { data: ownRows, error: ownError } = await db(req).from('conversation_participants')
    .select('conversation_id,last_read_at')
    .eq('user_id', req.session.user.id);
  if (ownError) throw new Error(`Unable to load your conversations: ${ownError.message}`);
  const ownReadAt = new Map((ownRows || []).map((row) => [row.conversation_id, row.last_read_at]));
  const ids = [...ownReadAt.keys()];
  if (!ids.length) return [];

  const [conversationResult, participantResult, messageResult] = await Promise.all([
    db(req).from('conversations').select('id,type,project_id,counterparty_id,subject,updated_at,created_by')
      .in('id', ids).order('updated_at', { ascending: false }),
    db(req).from('conversation_participants').select('conversation_id,user_id')
      .in('conversation_id', ids),
    db(req).from('messages').select('conversation_id,sender_id,body,created_at')
      .in('conversation_id', ids).order('created_at', { ascending: false }).limit(2000)
  ]);
  if (conversationResult.error) throw new Error(`Unable to load conversation details: ${conversationResult.error.message}`);
  if (participantResult.error) throw new Error(`Unable to load conversation participants: ${participantResult.error.message}`);
  if (messageResult.error) throw new Error(`Unable to load conversation activity: ${messageResult.error.message}`);

  const participantIds = [...new Set((participantResult.data || []).map((row) => row.user_id))];
  const projectIds = [...new Set((conversationResult.data || []).map((row) => row.project_id).filter(Boolean))];
  const [profileResult, projectResult] = await Promise.all([
    participantIds.length
      ? adminClient.from('profiles').select('id,full_name,email,role').in('id', participantIds)
      : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? adminClient.from('project_ideas').select('id,title').in('id', projectIds)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (profileResult.error) throw new Error(`Unable to load conversation participants: ${profileResult.error.message}`);
  if (projectResult.error) throw new Error(`Unable to load conversation project names: ${projectResult.error.message}`);

  const profilesById = new Map((profileResult.data || []).map((profile) => [profile.id, profile]));
  const projectsById = new Map((projectResult.data || []).map((project) => [project.id, project]));
  const participantsByConversation = new Map();
  (participantResult.data || []).forEach((row) => {
    if (!participantsByConversation.has(row.conversation_id)) participantsByConversation.set(row.conversation_id, []);
    const profile = profilesById.get(row.user_id);
    if (profile && profile.id !== req.session.user.id) participantsByConversation.get(row.conversation_id).push(profile);
  });
  const latestMessageByConversation = new Map();
  const unreadByConversation = new Map();
  (messageResult.data || []).forEach((message) => {
    if (!latestMessageByConversation.has(message.conversation_id)) {
      latestMessageByConversation.set(message.conversation_id, message);
    }
    if (message.sender_id !== req.session.user.id) {
      const lastReadAt = ownReadAt.get(message.conversation_id);
      if (!lastReadAt || new Date(message.created_at) > new Date(lastReadAt)) {
        unreadByConversation.set(message.conversation_id, (unreadByConversation.get(message.conversation_id) || 0) + 1);
      }
    }
  });

  return (conversationResult.data || []).map((conversation) => ({
    ...conversation,
    title: conversation.type === 'project'
      ? projectsById.get(conversation.project_id)?.title || 'Project conversation'
      : conversation.subject || 'Private conversation',
    participants: participantsByConversation.get(conversation.id) || [],
    latest_message: latestMessageByConversation.get(conversation.id) || null,
    unread_count: unreadByConversation.get(conversation.id) || 0
  }));
}

function normalizeMatchValue(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const AFRICAN_COUNTRIES = new Set([
  'algeria', 'angola', 'benin', 'botswana', 'burkina faso', 'burundi', 'cameroon',
  'cape verde', 'central african republic', 'chad', 'comoros', 'democratic republic of the congo',
  'republic of the congo', 'cote d ivoire', 'djibouti', 'egypt', 'equatorial guinea',
  'eritrea', 'eswatini', 'ethiopia', 'gabon', 'gambia', 'ghana', 'guinea',
  'guinea bissau', 'kenya', 'lesotho', 'liberia', 'libya', 'madagascar', 'malawi',
  'mali', 'mauritania', 'mauritius', 'morocco', 'mozambique', 'namibia', 'niger',
  'nigeria', 'rwanda', 'sao tome and principe', 'senegal', 'seychelles', 'sierra leone',
  'somalia', 'south africa', 'south sudan', 'sudan', 'tanzania', 'togo', 'tunisia',
  'uganda', 'zambia', 'zimbabwe'
]);

function matchProjectDonors(project, records) {
  const projectCountry = normalizeMatchValue(project.country);
  const projectSector = normalizeMatchValue(project.sector);
  const coverage = (record) => (record.countries_funded || []).map(normalizeMatchValue);
  const matchesCountry = (record) => {
    const countries = coverage(record);
    if (countries.includes(projectCountry)) return 'Country coverage matches';
    if (countries.some((item) => item.includes('worldwide') || item === 'global')) return 'Funds projects worldwide';
    if (AFRICAN_COUNTRIES.has(projectCountry)
        && countries.some((item) => item.includes('africa') || item === 'sub saharan')) {
      return 'Funds projects across Africa';
    }
    return '';
  };

  return records
    .filter((record) => record.record_type === 'Funder' && record.status === 'Active')
    .filter((record) => project.church_preference === 'Any' || record.church_status === project.church_preference)
    .map((record) => {
      const sectorMatch = (record.sectors || []).some((sector) => normalizeMatchValue(sector) === projectSector);
      const countryReason = matchesCountry(record);
      const categoryMatch = project.primary_category && record.primary_category === project.primary_category;
      if (!sectorMatch && !countryReason && !categoryMatch) return null;
      const fitScore = record.fit === 'High' ? 2 : record.fit === 'Medium' ? 1 : 0;
      const reasons = [];
      if (sectorMatch) reasons.push(`Supports ${project.sector}`);
      if (countryReason) reasons.push(countryReason);
      if (categoryMatch) reasons.push(`Matches the ${project.primary_category} focus`);
      if (record.fit === 'High') reasons.push('High recorded fit');
      else if (record.fit === 'Medium') reasons.push('Medium recorded fit');
      return {
        ...record,
        matchScore: (sectorMatch ? 5 : 0) + (countryReason ? 4 : 0) + (categoryMatch ? 3 : 0) + fitScore,
        whyMatch: reasons.join(' · ')
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.matchScore - a.matchScore
      || (FITS.indexOf(a.fit) < 0 ? FITS.length : FITS.indexOf(a.fit))
        - (FITS.indexOf(b.fit) < 0 ? FITS.length : FITS.indexOf(b.fit))
      || a.name.localeCompare(b.name));
}

function filterRecords(records, query) {
  const q = String(query.q || '').trim().toLowerCase();
  const fitOrder = { High: 0, Medium: 1, Low: 2 };
  const filtered = records.filter((record) => {
    if (q && ![
      record.id, record.name, record.description, record.organisation_type,
      record.headquarters, record.funding_priorities, record.requirements_eligibility,
      ...(record.countries_funded || []), ...(record.sectors || [])
    ].some((value) => String(value || '').toLowerCase().includes(q))) return false;
    if (query.record_type && record.record_type !== query.record_type) return false;
    if (query.primary_category && record.primary_category !== query.primary_category) return false;
    if (query.church_status && record.church_status !== query.church_status) return false;
    if (query.country && !(record.countries_funded || []).includes(query.country)) return false;
    if (query.sector && !(record.sectors || []).includes(query.sector)) return false;
    if (query.fit && record.fit !== query.fit) return false;
    if (query.status && record.status !== query.status) return false;
    if (['true', 'false'].includes(query.comboni_projects)
        && record.comboni_projects !== (query.comboni_projects === 'true')) return false;
    if (['true', 'false'].includes(query.case_relevant)
        && record.case_relevant !== (query.case_relevant === 'true')) return false;
    if (['true', 'false'].includes(query.ist_relevant)
        && record.ist_relevant !== (query.ist_relevant === 'true')) return false;
    return true;
  });
  if (query.sort === 'name') filtered.sort((a, b) => a.name.localeCompare(b.name));
  else if (query.sort === 'deadline') filtered.sort((a, b) => {
    if (!a.next_deadline) return b.next_deadline ? 1 : a.name.localeCompare(b.name);
    if (!b.next_deadline) return -1;
    return a.next_deadline.localeCompare(b.next_deadline) || a.name.localeCompare(b.name);
  });
  else if (query.sort === 'fit') filtered.sort((a, b) =>
    (fitOrder[a.fit] ?? 3) - (fitOrder[b.fit] ?? 3) || a.name.localeCompare(b.name));
  return filtered;
}

async function parseWorkbook(buffer, extension) {
  const workbook = new ExcelJS.Workbook();
  if (extension === '.csv') {
    await workbook.csv.read(Readable.from([buffer]));
  } else {
    await workbook.xlsx.load(buffer);
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new Error('The uploaded file does not contain a worksheet.');
  if (worksheet.columnCount > 200) throw new Error('Import files may contain at most 200 columns.');
  const matrix = [];
  let exceedsRowLimit = false;
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    if (matrix.length >= 5001) {
      exceedsRowLimit = true;
      return;
    }
    matrix.push(Array.from({ length: worksheet.columnCount }, (_, index) => {
      const value = row.getCell(index + 1).value;
      if (value instanceof Date || typeof value !== 'object' || value === null) return value ?? '';
      if ('result' in value) return value.result ?? '';
      if ('text' in value) return value.text;
      return '';
    }));
  });
  if (exceedsRowLimit) throw new Error('Import files may contain at most 5,000 data rows.');
  if (!matrix.length) throw new Error('The uploaded file is empty.');
  const headers = matrix[0].map((header) => String(header || '').trim());
  if (!headers.some(Boolean)) throw new Error('The first row must contain column headers.');
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
    throw new Error('Column headers must be non-empty and unique.');
  }
  const rows = matrix.slice(1).filter((row) => row.some((value) => String(value ?? '').trim() !== ''));
  if (rows.length > 5000) throw new Error('Import files may contain at most 5,000 data rows.');
  return { headers, rows };
}

function mapImportRows(headers, rows, mapping, actorId) {
  const selected = mapping && typeof mapping === 'object' ? mapping : {};
  const normalizedMapping = {};
  RECORD_FIELDS.forEach((field) => {
    const header = selected[field] || (headers.includes(field) ? field : '');
    if (header && !headers.includes(header)) throw new Error(`Unknown source column selected for ${field}.`);
    normalizedMapping[field] = header;
  });
  if (!normalizedMapping.id) throw new Error('Map the id field to a source column before importing.');

  const ids = new Set();
  return rows.map((row, index) => {
    const values = {};
    RECORD_FIELDS.forEach((field) => {
      const source = normalizedMapping[field];
      if (source) values[field] = row[headers.indexOf(source)];
    });
    if (!normalizedMapping.tags_check || !String(values.tags_check || '').trim()) {
      values.tags_check = 'Auto-filled - verify';
    }
    const record = recordFromInput(values, actorId);
    if (ids.has(record.id)) throw new Error(`The import contains duplicate ID ${record.id}.`);
    ids.add(record.id);
    return record;
  });
}

function csvEscape(value) {
  let text = Array.isArray(value) ? value.join('|') : String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function campaignAdFromInput(input, actorId) {
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const campaignType = text(input?.campaign_type);
  const title = text(input?.title);
  const message = text(input?.message);
  const imageUrl = text(input?.image_url);
  const targetUrl = text(input?.target_url);
  const ctaLabel = text(input?.cta_label) || 'Learn more';
  const startsAt = text(input?.starts_at);
  const endsAt = text(input?.ends_at);
  if (!['internal', 'external'].includes(campaignType)) throw new Error('Choose an internal or external campaign.');
  if (!title || title.length > 140) throw new Error('Campaign title is required and must be 140 characters or fewer.');
  if (message.length > 600 || ctaLabel.length > 40) throw new Error('Campaign message or button label is too long.');
  const validUrl = (value, label) => {
    if (!value) return null;
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
      return url.toString();
    } catch { throw new Error(`${label} must be a valid HTTP or HTTPS URL.`); }
  };
  const start = startsAt ? new Date(startsAt) : new Date();
  const end = endsAt ? new Date(endsAt) : null;
  if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime())) || (end && end <= start)) {
    throw new Error('Choose a valid campaign schedule; the end must be after the start.');
  }
  return {
    campaign_type: campaignType, title, message, image_url: validUrl(imageUrl, 'Image URL'),
    target_url: validUrl(targetUrl, 'Destination URL'), cta_label: ctaLabel,
    starts_at: start.toISOString(), ends_at: end?.toISOString() || null,
    is_published: input?.is_published === true, created_by: actorId, updated_at: new Date().toISOString()
  };
}

const campaignAdEventStreams = new Set();
const liveUpdateEventStreams = new Set();
let campaignAdsRealtimeConnected = false;

function setCampaignAdsRealtimeConnected(connected) {
  if (campaignAdsRealtimeConnected === connected) return;
  campaignAdsRealtimeConnected = connected;
  const message = `event: campaign-ads-connection\ndata: ${JSON.stringify({ connected })}\n\n`;
  for (const response of campaignAdEventStreams) {
    if (response.destroyed || response.writableEnded) {
      campaignAdEventStreams.delete(response);
    } else {
      response.write(message);
    }
  }
  const liveMessage = `event: live-connection\ndata: ${JSON.stringify({ connected })}\n\n`;
  for (const response of liveUpdateEventStreams) {
    if (response.destroyed || response.writableEnded) {
      liveUpdateEventStreams.delete(response);
    } else {
      response.write(liveMessage);
    }
  }
}

function broadcastCampaignAdsChanged() {
  for (const response of campaignAdEventStreams) {
    if (response.destroyed || response.writableEnded) {
      campaignAdEventStreams.delete(response);
    } else {
      response.write('event: campaign-ads-updated\ndata: {}\n\n');
    }
  }
}

function broadcastLiveUpdate(resource) {
  const message = `event: live-update\ndata: ${JSON.stringify({ resource })}\n\n`;
  for (const response of liveUpdateEventStreams) {
    if (response.destroyed || response.writableEnded) {
      liveUpdateEventStreams.delete(response);
    } else {
      response.write(message);
    }
  }
}

function isCampaignAdsTableUnavailable(error) {
  return error?.code === 'PGRST205'
    || /could not find the table ['"]?public\.campaign_ads['"]? in the schema cache/i.test(error?.message || '');
}

function campaignAdsSchemaMessage() {
  return 'Campaign advertising is not set up in Supabase. Run supabase/schema.sql in the Supabase SQL Editor, then reload the schema cache.';
}

async function loadLiveCampaignAds(req) {
  const now = new Date().toISOString();
  const { data, error } = await db(req).from('campaign_ads')
    .select('id,campaign_type,title,message,image_url,target_url,cta_label,ends_at')
    .eq('is_published', true).lte('starts_at', now)
    .or(`ends_at.is.null,ends_at.gt.${now}`).order('starts_at', { ascending: false }).limit(6);
  if (isCampaignAdsTableUnavailable(error)) return { campaignAds: [], available: false };
  if (error) throw new Error(`Unable to load live campaigns: ${error.message}`);
  return { campaignAds: data || [], available: true };
}

async function loadHomePortfolio(req) {
  const [projectsResult, opportunitiesResult] = await Promise.all([
    db(req).from('project_ideas')
      .select('id,title,country,sector,stage,description,budget_usd,updated_at')
      .eq('is_published', true)
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(6),
    db(req).from('sponsor_opportunities')
      .select('id,title,organization,country,category,opportunity_type,budget_range,deadline,description,created_at')
      .eq('status', 'published')
      .order('deadline', { ascending: true, nullsFirst: false })
      .limit(6)
  ]);
  if (projectsResult.error) throw new Error(`Unable to load home projects: ${projectsResult.error.message}`);
  if (opportunitiesResult.error) throw new Error(`Unable to load home funding opportunities: ${opportunitiesResult.error.message}`);
  return {
    projects: projectsResult.data || [],
    fundingOpportunities: opportunitiesResult.data || []
  };
}

async function loadPublicHomePortfolio() {
  if (!adminClient) throw new Error('The public project dashboard requires a configured Supabase service-role key.');
  const [projectsResult, opportunitiesResult] = await Promise.all([
    adminClient.from('project_ideas')
      .select('title,country,sector,stage,primary_category,description,budget_usd,beneficiaries,updated_at', { count: 'exact' })
      .eq('is_published', true)
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(6),
    adminClient.from('sponsor_opportunities')
      .select('id,title,organization,country,category,opportunity_type,budget_range,deadline,description,created_at', { count: 'exact' })
      .eq('status', 'published')
      .order('deadline', { ascending: true, nullsFirst: false })
      .limit(6)
  ]);
  if (projectsResult.error) throw new Error(`Unable to load public projects: ${projectsResult.error.message}`);
  if (opportunitiesResult.error) throw new Error(`Unable to load public funding offers: ${opportunitiesResult.error.message}`);
  return {
    projects: projectsResult.data || [],
    fundingOpportunities: opportunitiesResult.data || [],
    projectCount: projectsResult.count || 0,
    fundingOpportunityCount: opportunitiesResult.count || 0
  };
}

app.get('/', (req, res) => {
  if (req.session.user && !req.session.user.must_change_password) {
    return res.redirect('/home');
  }
  res.set('Cache-Control', 'no-store');
  res.render('reference', {});
});

app.get(['/reference', '/landing'], (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.render('reference', {});
});

app.get('/api/public/portfolio', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await loadPublicHomePortfolio());
}));

app.get('/api/dashboard/stats', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let records = [];
  try {
    records = await loadRecords(req);
  } catch (error) {
    console.error('Unable to load public dashboard statistics:', error.message);
  }
  const upcomingDeadlines = records
    .filter((record) => record.next_deadline)
    .sort((a, b) => String(a.next_deadline).localeCompare(String(b.next_deadline)))
    .slice(0, 12);
  res.json({
    summary: {
      totalRecords: records.length,
      funders: records.filter((record) => record.record_type === 'Funder').length,
      fellowships: records.filter((record) => record.record_type === 'Fellowship / Award').length,
      searchPlatforms: records.filter((record) => record.record_type === 'Search platform').length
    },
    upcomingDeadlines,
    comboniProjectsStats: {
      totalBudget: 0,
      totalBeneficiaries: 0,
      recentProjects: []
    },
    funderStats: {
      recentFunders: records.slice(0, 12)
    }
  });
}));

app.get('/api/records', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const records = await loadRecords(req);
  res.json({ records, favourites: [] });
}));

app.get('/api/record/:id', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const records = await loadRecords(req);
  const record = records.find((item) => String(item.id) === String(req.params.id));
  if (!record) return res.status(404).json({ error: 'Record not found.' });
  res.json({ record });
}));

app.get('/api/deadlines', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const records = await loadRecords(req);
  res.json({
    records: records
      .filter((record) => record.next_deadline)
      .sort((a, b) => String(a.next_deadline).localeCompare(String(b.next_deadline)))
  });
}));

app.get('/api/records/:id', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const records = await loadRecords(req);
  const record = records.find((item) => String(item.id) === String(req.params.id));
  if (!record) return res.status(404).json({ error: 'Record not found.' });
  res.json(record);
}));

app.get('/api/auth/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: req.session.user || null });
});

app.get('/api/favourites', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ favourites: [] });
});

app.get('/api/favourites/list', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ records: [], notes: {} });
});

app.post('/api/favourites/:id', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ favourite: true, id: req.params.id });
});

app.delete('/api/favourites/:id', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ favourite: false, id: req.params.id });
});

app.get('/api/projects', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ projects: [] });
});

app.get('/home', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const [records, favouriteIds, campaigns, homePortfolio] = await Promise.all([
    loadRecords(req),
    loadFavouriteIds(req),
    loadLiveCampaignAds(req),
    loadHomePortfolio(req)
  ]);
  const todayKey = new Date().toISOString().slice(0, 10);
  const deadlineLimit = new Date(`${todayKey}T00:00:00Z`);
  deadlineLimit.setUTCDate(deadlineLimit.getUTCDate() + 60);
  const deadlineLimitKey = deadlineLimit.toISOString().slice(0, 10);
  const upcomingDeadlines = records
    .filter((record) => record.status !== 'Closed'
      && record.next_deadline && record.next_deadline >= todayKey && record.next_deadline <= deadlineLimitKey)
    .sort((a, b) => a.next_deadline.localeCompare(b.next_deadline))
    .slice(0, 6);
  const recentRecords = [...records]
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    .slice(0, 6);
  const categoryCounts = Object.fromEntries(CATEGORIES.map((category) => [
    category,
    records.filter((record) => record.primary_category === category).length
  ]));
  const homeStats = {
    records: records.length,
    funders: records.filter((record) => record.record_type === 'Funder').length,
    highFit: records.filter((record) => record.fit === 'High').length,
    favouriteCount: favouriteIds.size
  };
  res.set('Cache-Control', 'no-store');
  res.render('home', {
    user: req.session.user,
    homeStats,
    favouriteIds,
    categoryCounts,
    recentRecords,
    upcomingDeadlines,
    ...homePortfolio,
    campaignAds: campaigns.campaignAds,
    campaignAdsAvailable: campaigns.available
  });
}));

app.get('/api/home/portfolio', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await loadHomePortfolio(req));
}));
app.get('/register', (req, res) => res.redirect('/login?invite=1'));

app.get('/login', (req, res) => {
  if (req.session.user && !req.session.user.must_change_password) return res.redirect('/dashboard');
  res.set('Cache-Control', 'no-store');
  res.render('login', {
    user: req.session.user || null,
    supabaseConfigured: supabaseReady,
    forcePasswordChange: Boolean(req.session.user && req.session.user.must_change_password)
  });
});

app.get('/dashboard', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'admin') return res.redirect('/admin/dashboard');
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  res.set('Cache-Control', 'no-store');
  const campaigns = await loadLiveCampaignAds(req);
  res.render('user-dashboard', {
    user: req.session.user,
    campaignAds: campaigns.campaignAds,
    campaignAdsAvailable: campaigns.available
  });
}));

app.get('/sponsor/dashboard', requireRole('sponsor'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.render('sponsor-dashboard', { user: req.session.user });
});

app.get('/api/sponsor/dashboard', requireRole('sponsor'), asyncRoute(async (req, res) => {
  const [opportunitiesResult, applicationsResult, assignmentsResult, publishedProjectsResult] = await Promise.all([
    db(req).from('sponsor_opportunities').select('*').order('created_at', { ascending: false }),
    db(req).from('sponsor_opportunity_applications').select('*').order('created_at', { ascending: false }),
    db(req).from('sponsor_project_assignments').select('project_id,admin_note,created_at')
      .eq('sponsor_id', req.session.user.id).order('created_at', { ascending: false }),
    db(req).from('project_ideas')
      .select('id,title,description,country,sector,stage,primary_category,budget_usd,funding_secured_usd,beneficiaries,is_published,created_at,updated_at')
      .eq('is_published', true).order('updated_at', { ascending: false })
  ]);
  if (opportunitiesResult.error) throw new Error(`Unable to load your funding opportunities: ${opportunitiesResult.error.message}`);
  if (applicationsResult.error) throw new Error(`Unable to load opportunity applications: ${applicationsResult.error.message}`);
  if (assignmentsResult.error) throw new Error(`Unable to load your project assignments: ${assignmentsResult.error.message}`);
  if (publishedProjectsResult.error) throw new Error(`Unable to load published projects: ${publishedProjectsResult.error.message}`);

  const assignments = assignmentsResult.data || [];
  const assignmentsByProject = new Map(assignments.map((assignment) => [assignment.project_id, assignment]));
  const publishedProjectIds = new Set((publishedProjectsResult.data || []).map((project) => project.id));
  const assignedPrivateProjectIds = [...assignmentsByProject.keys()]
    .filter((projectId) => !publishedProjectIds.has(projectId));
  const assignedPrivateProjectsResult = assignedPrivateProjectIds.length
    ? await db(req).from('project_ideas')
      .select('id,title,description,country,sector,stage,primary_category,budget_usd,funding_secured_usd,beneficiaries,is_published,created_at,updated_at')
      .in('id', assignedPrivateProjectIds)
    : { data: [], error: null };
  if (assignedPrivateProjectsResult.error) throw new Error(`Unable to load assigned projects: ${assignedPrivateProjectsResult.error.message}`);

  const projectById = new Map();
  [...(publishedProjectsResult.data || []), ...(assignedPrivateProjectsResult.data || [])]
    .forEach((project) => projectById.set(project.id, project));
  const projectRows = [...projectById.values()];
  const projectIds = projectRows.map((project) => project.id);
  const [milestonesResult, pledgesResult] = await Promise.all([
    projectIds.length
      ? db(req).from('project_milestones').select('*').in('project_id', projectIds).order('position')
      : Promise.resolve({ data: [], error: null }),
    db(req).from('fundraising_pledges')
      .select('id,project_id,amount,currency,status,note,created_at')
      .eq('sponsor_id', req.session.user.id)
      .order('created_at', { ascending: false })
  ]);
  if (milestonesResult.error) throw new Error(`Unable to load project milestones: ${milestonesResult.error.message}`);
  if (pledgesResult.error) throw new Error(`Unable to load your project funding: ${pledgesResult.error.message}`);

  const projects = projectRows.map((project) => ({
    ...project,
    assignment: assignmentsByProject.get(project.id),
    milestones: (milestonesResult.data || []).filter((milestone) => milestone.project_id === project.id),
    pledges: (pledgesResult.data || []).filter((pledge) => pledge.project_id === project.id)
  }));
  const applicationCounts = new Map();
  (applicationsResult.data || []).forEach((application) => {
    applicationCounts.set(application.opportunity_id, (applicationCounts.get(application.opportunity_id) || 0) + 1);
  });
  res.set('Cache-Control', 'no-store');
  res.json({
    opportunities: (opportunitiesResult.data || []).map((opportunity) => ({
      ...opportunity,
      application_count: applicationCounts.get(opportunity.id) || 0
    })),
    applications: applicationsResult.data || [],
    projects
  });
}));

app.post('/api/sponsor/opportunities', requireRole('sponsor'), asyncRoute(async (req, res) => {
  let opportunity;
  try {
    opportunity = sponsorOpportunityPayload(req.body, req.session.user.organization || '');
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const { data, error } = await db(req).from('sponsor_opportunities').insert({
    ...opportunity,
    sponsor_id: req.session.user.id
  }).select('*').single();
  if (error) return res.status(error.code === '42501' ? 403 : 400).json({ error: error.message });
  broadcastLiveUpdate('sponsors');
  res.status(201).json({ opportunity: data });
}));

app.patch('/api/sponsor/opportunities/:id', requireRole('sponsor'), asyncRoute(async (req, res) => {
  let opportunity;
  try {
    opportunity = sponsorOpportunityPayload(req.body, req.session.user.organization || '');
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const { data, error } = await db(req).from('sponsor_opportunities').update({
    ...opportunity,
    status: 'pending_review',
    updated_at: new Date().toISOString()
  }).eq('id', req.params.id)
    .eq('sponsor_id', req.session.user.id)
    .in('status', ['pending_review', 'rejected'])
    .select('*').maybeSingle();
  if (error) return res.status(error.code === '42501' ? 403 : 400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Opportunity not found or no longer editable.' });
  broadcastLiveUpdate('sponsors');
  res.json({ opportunity: data });
}));

app.patch('/api/sponsor/opportunity-applications/:id', requireRole('sponsor'), asyncRoute(async (req, res) => {
  const status = req.body?.status;
  if (!['received', 'reviewing', 'shortlisted', 'declined', 'awarded'].includes(status)) {
    return res.status(400).json({ error: 'Choose a valid application status.' });
  }
  const { data, error } = await db(req).from('sponsor_opportunity_applications').update({
    status,
    updated_at: new Date().toISOString()
  }).eq('id', req.params.id).select('id,opportunity_id,status,updated_at').maybeSingle();
  if (error) return res.status(error.code === '42501' ? 403 : 400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Application not found.' });
  broadcastLiveUpdate('sponsors');
  res.json({ application: data });
}));

app.get('/profile', requireUser, asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let avatarUrl = null;
  if (req.session.user.avatar_path) {
    if (!adminClient) return res.status(503).send('Profile picture access requires the Supabase service-role key.');
    const { data, error } = await adminClient.storage.from(PROFILE_AVATAR_BUCKET)
      .createSignedUrl(req.session.user.avatar_path, 60 * 60);
    if (error || !data?.signedUrl) {
      throw new Error(`Unable to load your profile picture: ${error?.message || 'No signed URL was returned.'}`);
    }
    avatarUrl = data.signedUrl;
  }
  res.render('profile', { user: req.session.user, avatarUrl });
}));

app.post('/api/profile/avatar', requireRole('member', 'admin', 'sponsor'), handleAvatarUpload, asyncRoute(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a JPEG, PNG, or WebP profile picture.' });
  if (!adminClient) return res.status(503).json({ error: 'Profile picture uploads require the Supabase service-role key.' });
  const format = getAvatarFormat(req.file.buffer);
  if (!format) return res.status(400).json({ error: 'Profile pictures must be valid JPEG, PNG, or WebP images.' });

  const avatarPath = `${req.session.user.id}/${randomUUID()}.${format.extension}`;
  const { error: uploadError } = await db(req).storage.from(PROFILE_AVATAR_BUCKET).upload(
    avatarPath,
    req.file.buffer,
    { contentType: format.contentType, cacheControl: '3600', upsert: false }
  );
  if (uploadError) return res.status(400).json({ error: `Unable to upload profile picture: ${uploadError.message}` });

  const { data: signedUrl, error: signedUrlError } = await adminClient.storage
    .from(PROFILE_AVATAR_BUCKET).createSignedUrl(avatarPath, 60 * 60);
  if (signedUrlError || !signedUrl?.signedUrl) {
    const cleanupError = await removeProfileAvatar(req, avatarPath, 'remove an unlinked profile picture');
    return res.status(503).json({
      error: `Unable to prepare your profile picture: ${signedUrlError?.message || 'No signed URL was returned.'}`,
      ...(cleanupError ? { warning: 'The uploaded image could not be removed; contact the administrator.' } : {})
    });
  }

  const { data: profile, error: profileError } = await adminClient.from('profiles')
    .update({ avatar_path: avatarPath })
    .eq('id', req.session.user.id)
    .select('avatar_path')
    .maybeSingle();
  if (profileError || !profile) {
    const cleanupError = await removeProfileAvatar(req, avatarPath, 'clean up an unlinked profile picture');
    if (profileError) {
      return res.status(503).json({
        error: `The picture uploaded, but your profile could not be updated: ${profileError.message}`,
        ...(cleanupError ? { warning: 'The uploaded image could not be removed; contact the administrator.' } : {})
      });
    }
    return res.status(404).json({
      error: 'Your profile could not be found.',
      ...(cleanupError ? { warning: 'The uploaded image could not be removed; contact the administrator.' } : {})
    });
  }

  const previousPath = req.session.user.avatar_path;
  req.session.user.avatar_path = profile.avatar_path;
  const cleanupError = previousPath
    ? await removeProfileAvatar(req, previousPath, 'remove the previous profile picture')
    : null;
  const auditWarning = await writeAuditEvent(req.session.user.id, 'profile_picture_updated', 'profile', req.session.user.id);
  const warnings = [];
  if (cleanupError) warnings.push('Your new picture is saved, but the previous image could not be removed.');
  if (auditWarning) warnings.push(auditWarning);
  res.json({
    avatar_url: signedUrl.signedUrl,
    ...(warnings.length ? { warning: warnings.join(' ') } : {})
  });
}));

app.delete('/api/profile/avatar', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Profile picture removal requires the Supabase service-role key.' });
  const previousPath = req.session.user.avatar_path;
  if (!previousPath) return res.json({ deleted: false });

  const { data: profile, error } = await adminClient.from('profiles')
    .update({ avatar_path: null })
    .eq('id', req.session.user.id)
    .select('id')
    .maybeSingle();
  if (error) return res.status(503).json({ error: `Unable to remove your profile picture: ${error.message}` });
  if (!profile) return res.status(404).json({ error: 'Your profile could not be found.' });

  req.session.user.avatar_path = null;
  const cleanupError = await removeProfileAvatar(req, previousPath, 'remove a deleted profile picture');
  const auditWarning = await writeAuditEvent(req.session.user.id, 'profile_picture_removed', 'profile', req.session.user.id);
  const warnings = [];
  if (cleanupError) warnings.push('Your picture was removed from your profile, but its stored file could not be deleted.');
  if (auditWarning) warnings.push(auditWarning);
  res.json({
    deleted: true,
    ...(warnings.length ? { warning: warnings.join(' ') } : {})
  });
}));

app.get('/messages', requireUser, asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).send('Messaging requires the Supabase service-role key.');
  const [profilesResult, projectsResult] = await Promise.all([
    adminClient.from('profiles').select('id,full_name,email,role').eq('is_active', true),
    db(req).from('project_ideas').select('id,title,is_published,created_by').order('title')
  ]);
  if (profilesResult.error) throw new Error(`Unable to load message contacts: ${profilesResult.error.message}`);
  if (projectsResult.error) throw new Error(`Unable to load message projects: ${projectsResult.error.message}`);

  const contacts = (profilesResult.data || []).filter((profile) =>
    req.session.user.role === 'admin' ? profile.role === 'member' : profile.role === 'admin');
  const projects = (projectsResult.data || []).filter((project) =>
    req.session.user.role === 'admin' || project.is_published || project.created_by === req.session.user.id);
  res.set('Cache-Control', 'no-store');
  res.render('messages', { user: req.session.user, contacts, projects });
}));

app.get('/fundraising', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const [projectResult, pledgeResult] = await Promise.all([
    db(req).from('project_ideas').select('id,title,is_published,created_by').order('title'),
    db(req).from('fundraising_pledges').select('*').order('created_at', { ascending: false })
  ]);
  if (projectResult.error) throw new Error(`Unable to load fundraising projects: ${projectResult.error.message}`);
  if (pledgeResult.error) throw new Error(`Unable to load pledges: ${pledgeResult.error.message}`);

  const projects = (projectResult.data || []).filter((project) =>
    req.session.user.role === 'admin' || project.is_published);
  const pledgeProjectIds = [...new Set((pledgeResult.data || []).map((pledge) => pledge.project_id))];
  const projectTitles = new Map(projects.map((project) => [project.id, project.title]));
  if (pledgeProjectIds.some((id) => !projectTitles.has(id))) {
    if (!adminClient) return res.status(503).send('Fundraising project details require the Supabase service-role key.');
    const { data: privateProjects, error } = await adminClient.from('project_ideas')
      .select('id,title').in('id', pledgeProjectIds);
    if (error) throw new Error(`Unable to load pledge project names: ${error.message}`);
    (privateProjects || []).forEach((project) => projectTitles.set(project.id, project.title));
  }
  if (pledgeProjectIds.some((id) => !projectTitles.has(id))) {
    throw new Error('Unable to resolve one or more pledge project names.');
  }
  const pledges = (pledgeResult.data || []).map((pledge) => ({
    ...pledge,
    project_title: projectTitles.get(pledge.project_id)
  }));
  res.set('Cache-Control', 'no-store');
  res.render('fundraising', {
    user: req.session.user,
    projects,
    pledges,
    selectedProjectId: typeof req.query.project_id === 'string' ? req.query.project_id : ''
  });
}));

app.get('/opportunities', requireRole('member', 'admin'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.render('opportunities', { user: req.session.user });
});

app.get('/api/opportunities', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const [opportunitiesResult, applicationsResult] = await Promise.all([
    db(req).from('sponsor_opportunities')
      .select('id,title,organization,country,category,opportunity_type,budget_range,deadline,description,status,created_at')
      .eq('status', 'published')
      .order('deadline', { ascending: true, nullsFirst: false }),
    db(req).from('sponsor_opportunity_applications').select('id,opportunity_id,status,created_at')
      .eq('applicant_id', req.session.user.id)
  ]);
  if (opportunitiesResult.error) return res.status(400).json({ error: opportunitiesResult.error.message });
  if (applicationsResult.error) return res.status(400).json({ error: applicationsResult.error.message });
  const applicationByOpportunity = new Map((applicationsResult.data || [])
    .map((application) => [application.opportunity_id, application]));
  res.set('Cache-Control', 'no-store');
  res.json({
    opportunities: (opportunitiesResult.data || []).map((opportunity) => ({
      ...opportunity,
      application: applicationByOpportunity.get(opportunity.id) || null
    }))
  });
}));

app.post('/api/opportunities/:id/applications', requireRole('member'), asyncRoute(async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length > 2000) return res.status(400).json({ error: 'Your message must be 2,000 characters or fewer.' });
  const { data: opportunity, error: opportunityError } = await db(req).from('sponsor_opportunities')
    .select('id,status,deadline').eq('id', req.params.id).maybeSingle();
  if (opportunityError) return res.status(400).json({ error: opportunityError.message });
  if (!opportunity || opportunity.status !== 'published'
    || (opportunity.deadline && opportunity.deadline < new Date().toISOString().slice(0, 10))) {
    return res.status(404).json({ error: 'This funding opportunity is no longer open for applications.' });
  }
  const { data, error } = await db(req).from('sponsor_opportunity_applications').insert({
    opportunity_id: opportunity.id,
    applicant_id: req.session.user.id,
    applicant_name: req.session.user.full_name || req.session.user.email,
    applicant_country: req.session.user.country || '',
    message
  }).select('id,opportunity_id,status,created_at').single();
  if (error?.code === '23505') return res.status(409).json({ error: 'You have already applied to this opportunity.' });
  if (error) return res.status(error.code === '42501' ? 403 : 400).json({ error: error.message });
  broadcastLiveUpdate('sponsors');
  res.status(201).json({ application: data });
}));

app.get('/funding', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const [allRecords, favouriteIds] = await Promise.all([
    loadRecords(req),
    loadFavouriteIds(req)
  ]);
  const records = filterRecords(allRecords, req.query);
  const countries = [...new Set(allRecords.flatMap((record) => record.countries_funded || []))].sort();
  const sectors = [...new Set(allRecords.flatMap((record) => record.sectors || []))].sort();
  res.set('Cache-Control', 'no-store');
  res.render('index', {
    user: req.session.user,
    records,
    totalRecords: allRecords.length,
    favouriteIds,
    filters: req.query,
    categories: CATEGORIES,
    recordTypes: RECORD_TYPES,
    churchStatuses: CHURCH_STATUSES,
    fits: FITS,
    statuses: RECORD_STATUSES,
    countries,
    sectors
  });
}));

app.get('/favourites', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const [records, favouriteIds] = await Promise.all([
    loadRecords(req),
    loadFavouriteIds(req)
  ]);
  const recordsById = new Map(records.map((record) => [record.id, record]));
  const favourites = [...favouriteIds]
    .map((id) => recordsById.get(id))
    .filter(Boolean);
  res.set('Cache-Control', 'no-store');
  res.render('favourites', { user: req.session.user, records: favourites });
}));

app.get('/deadlines', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const records = await loadRecords(req);
  const todayKey = new Date().toISOString().slice(0, 10);
  const deadlines = records
    .filter((record) => record.status !== 'Closed' && record.next_deadline && record.next_deadline >= todayKey)
    .sort((a, b) => a.next_deadline.localeCompare(b.next_deadline));
  const fellowships = records.filter((record) => record.record_type === 'Fellowship / Award')
    .sort((a, b) => a.name.localeCompare(b.name));
  const calendarEvents = deadlines.map((record) => ({
    id: record.id,
    name: record.name,
    record_type: record.record_type,
    primary_category: record.primary_category,
    next_deadline: record.next_deadline
  }));
  res.set('Cache-Control', 'no-store');
  res.render('deadlines', {
    user: req.session.user,
    deadlines,
    fellowships,
    calendarEvents: safeJson(calendarEvents)
  });
}));

app.get('/projects', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const [board, records, donorResult] = await Promise.all([
    loadProjectBoard(req),
    loadRecords(req),
    db(req).from('project_donors').select('project_id,donor_id,role,amount_usd')
  ]);
  if (donorResult.error) throw new Error(`Unable to load project donor links: ${donorResult.error.message}`);

  const allProjects = board.projects;
  const donorLinks = donorResult.data || [];
  const filters = {
    country: typeof req.query.country === 'string' ? req.query.country : '',
    sector: SECTORS.includes(req.query.sector) ? req.query.sector : '',
    stage: PROJECT_STAGES.includes(req.query.stage) ? req.query.stage : '',
    year: /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : ''
  };
  const projectCountries = [...new Set(allProjects.map((project) => project.country).filter(Boolean))].sort();
  const projectYears = [...new Set(allProjects.map((project) => new Date(project.created_at).getUTCFullYear()))]
    .filter(Number.isFinite).sort((a, b) => b - a);
  const filteredProjects = allProjects.filter((project) =>
    (!filters.country || project.country === filters.country)
    && (!filters.sector || project.sector === filters.sector)
    && (!filters.stage || project.stage === filters.stage)
    && (!filters.year || String(new Date(project.created_at).getUTCFullYear()) === filters.year));
  const recordsById = new Map(records.map((record) => [record.id, record]));
  const projectList = filteredProjects.map((project) => ({
    ...project,
    canEdit: req.session.user.role === 'admin' || project.created_by === req.session.user.id,
    canApply: req.session.user.role === 'member' && project.is_published
      && project.created_by !== req.session.user.id && !project.application,
    donors: donorLinks.filter((link) => link.project_id === project.id).map((link) => ({
      ...link,
      record: recordsById.get(link.donor_id)
    })).filter((link) => link.record)
  }));
  const selectedProjectRecord = allProjects.find((project) => project.id === req.query.project_id) || null;
  const selectedProject = selectedProjectRecord ? {
    ...selectedProjectRecord,
    canEdit: req.session.user.role === 'admin'
      || selectedProjectRecord.created_by === req.session.user.id,
    canManageMilestones: req.session.user.role === 'admin'
      || selectedProjectRecord.created_by === req.session.user.id
  } : null;
  const editingProject = allProjects.find((project) => project.id === req.query.edit_id
    && (req.session.user.role === 'admin' || project.created_by === req.session.user.id)) || null;
  const selectedDonorLinks = selectedProject
    ? new Map(donorLinks.filter((link) => link.project_id === selectedProject.id).map((link) => [link.donor_id, link]))
    : new Map();
  const matches = selectedProject
    ? matchProjectDonors(selectedProject, records).map((record) => ({
      ...record,
      role: selectedDonorLinks.get(record.id)?.role || 'Suggested',
      amount_usd: selectedDonorLinks.get(record.id)?.amount_usd ?? null
    }))
    : [];

  res.set('Cache-Control', 'no-store');
  res.render('projects', {
    user: req.session.user,
    projects: projectList,
    countries: projectCountries,
    sectors: SECTORS,
    stages: PROJECT_STAGES,
    categories: CATEGORIES,
    churchPreferences: CHURCH_PREFERENCES,
    years: projectYears,
    filters,
    editingProject,
    selectedProject,
    matches,
    applications: board.applications,
    applicationStatuses: ['pending', 'approved', 'denied'],
    processStatuses: ['received', 'reviewing', 'interview', 'offer', 'completed']
  });
}));

app.get('/records/:id', requireUser, asyncRoute(async (req, res) => {
  if (req.session.user.role === 'sponsor') return res.redirect('/sponsor/dashboard');
  const { data: record, error } = await db(req).from('records')
    .select('*')
    .eq('id', req.params.id)
    .maybeSingle();
  if (error) throw new Error(`Unable to load funding record: ${error.message}`);
  if (!record) return res.status(404).render('error', { user: req.session.user, message: 'That funding record was not found.' });
  const { data: similar, error: similarError } = await db(req).from('records')
    .select('id,name,record_type,primary_category,fit,headquarters,countries_funded,sectors')
    .eq('primary_category', record.primary_category)
    .neq('id', record.id)
    .limit(5);
  if (similarError) throw new Error(`Unable to load related records: ${similarError.message}`);
  const related = (similar || []).sort((a, b) =>
    Number((b.sectors || []).some((sector) => (record.sectors || []).includes(sector)))
    - Number((a.sectors || []).some((sector) => (record.sectors || []).includes(sector))));
  const [favouriteResult, noteResult] = await Promise.all([
    db(req).from('favourites').select('record_id')
      .eq('user_id', req.session.user.id).eq('record_id', record.id).maybeSingle(),
    db(req).from('private_notes').select('note')
      .eq('user_id', req.session.user.id).eq('record_id', record.id).maybeSingle()
  ]);
  if (favouriteResult.error) throw new Error(`Unable to load favourite state: ${favouriteResult.error.message}`);
  if (noteResult.error) throw new Error(`Unable to load private note: ${noteResult.error.message}`);
  res.set('Cache-Control', 'no-store');
  res.render('record', {
    user: req.session.user,
    record,
    similar: related,
    isFavourite: Boolean(favouriteResult.data),
    privateNote: noteResult.data?.note || ''
  });
}));

app.get('/admin/sponsors', requireRole('admin'), asyncRoute(async (req, res) => {
  const [sponsorResult, opportunitiesResult, projectsResult, assignmentsResult, sponsorApplicationsResult] = await Promise.all([
    db(req).from('profiles').select('id,email,full_name,organization,country,is_active,must_change_password,created_at')
      .eq('role', 'sponsor').order('created_at', { ascending: false }),
    db(req).from('sponsor_opportunities').select('*').order('created_at', { ascending: false }),
    db(req).from('project_ideas').select('id,title,country,stage,is_published').order('title'),
    db(req).from('sponsor_project_assignments').select('sponsor_id,project_id,admin_note,created_at')
      .order('created_at', { ascending: false }),
    db(req).from('sponsor_opportunity_applications').select('opportunity_id')
  ]);
  if (sponsorResult.error) throw new Error(`Unable to load sponsor accounts: ${sponsorResult.error.message}`);
  if (opportunitiesResult.error) throw new Error(`Unable to load sponsor opportunities: ${opportunitiesResult.error.message}`);
  if (projectsResult.error) throw new Error(`Unable to load projects for sponsor assignments: ${projectsResult.error.message}`);
  if (assignmentsResult.error) throw new Error(`Unable to load sponsor project assignments: ${assignmentsResult.error.message}`);
  if (sponsorApplicationsResult.error) throw new Error(`Unable to load sponsor applications: ${sponsorApplicationsResult.error.message}`);

  const sponsorsById = new Map((sponsorResult.data || []).map((sponsor) => [sponsor.id, sponsor]));
  const projectsById = new Map((projectsResult.data || []).map((project) => [project.id, project]));
  const applicationCounts = new Map();
  (sponsorApplicationsResult.data || []).forEach(({ opportunity_id: opportunityId }) => {
    applicationCounts.set(opportunityId, (applicationCounts.get(opportunityId) || 0) + 1);
  });
  res.set('Cache-Control', 'no-store');
  res.render('admin-sponsors', {
    user: req.session.user,
    sponsors: sponsorResult.data || [],
    opportunities: (opportunitiesResult.data || []).map((opportunity) => ({
      ...opportunity,
      sponsor: sponsorsById.get(opportunity.sponsor_id),
      application_count: applicationCounts.get(opportunity.id) || 0
    })),
    projects: projectsResult.data || [],
    assignments: (assignmentsResult.data || []).map((assignment) => ({
      ...assignment,
      sponsor: sponsorsById.get(assignment.sponsor_id),
      project: projectsById.get(assignment.project_id)
    })).filter((assignment) => assignment.sponsor && assignment.project)
  });
}));

app.get(['/admin', '/admin/dashboard'], requireRole('admin'), asyncRoute(async (req, res) => {
  const [records, referencesResult, sourcesResult, profilesResult, authUsers, adsResult, board, pledgesResult, auditResult] = await Promise.all([
    loadRecords(req),
    db(req).from('funding_database_references').select('*').order('entry_type').order('name'),
    db(req).from('funding_database_sources').select('*').order('source_key'),
    db(req).from('profiles').select('id,email,full_name,role,is_active,must_change_password,created_at').order('created_at', { ascending: false }),
    loadAuthUsers(),
    db(req).from('campaign_ads').select('*').order('created_at', { ascending: false }),
    loadProjectBoard(req),
    db(req).from('fundraising_pledges').select('id,project_id,amount,currency,status,created_at').order('created_at', { ascending: false }),
    db(req).from('audit_logs').select('id,actor_id,action,entity_type,entity_id,details,created_at').order('created_at', { ascending: false }).limit(12)
  ]);
  if (referencesResult.error) throw new Error(`Unable to load funding database references: ${referencesResult.error.message}`);
  if (sourcesResult.error) throw new Error(`Unable to load funding database sources: ${sourcesResult.error.message}`);
  if (profilesResult.error) throw new Error(`Unable to load member list: ${profilesResult.error.message}`);
  if (pledgesResult.error) throw new Error(`Unable to load fundraising reports: ${pledgesResult.error.message}`);
  if (auditResult.error) throw new Error(`Unable to load audit history: ${auditResult.error.message}`);
  const campaignAdsAvailable = !isCampaignAdsTableUnavailable(adsResult.error);
  if (adsResult.error && campaignAdsAvailable) {
    throw new Error(`Unable to load campaigns: ${adsResult.error.message}`);
  }
  const authUsersById = new Map(authUsers.map((authUser) => [authUser.id, authUser]));
  const members = (profilesResult.data || []).map((member) => {
    const authUser = authUsersById.get(member.id);
    return {
      ...member,
      invitation_pending: Boolean(authUser && authUser.invited_at && !authUser.last_sign_in_at)
    };
  });
  const applicationsByStatus = {};
  board.applications.forEach((application) => {
    applicationsByStatus[application.status] = (applicationsByStatus[application.status] || 0) + 1;
  });
  const projectStageCounts = {};
  board.projects.forEach((project) => {
    projectStageCounts[project.stage] = (projectStageCounts[project.stage] || 0) + 1;
  });
  const pledgeTotalsByCurrency = {};
  (pledgesResult.data || []).filter((pledge) => pledge.status !== 'cancelled').forEach((pledge) => {
    const currency = pledge.currency || 'USD';
    pledgeTotalsByCurrency[currency] = (pledgeTotalsByCurrency[currency] || 0) + Number(pledge.amount || 0);
  });
  const profileById = new Map(members.map((member) => [member.id, member]));
  const auditLogs = (auditResult.data || []).map((log) => ({
    ...log,
    actor_name: profileById.get(log.actor_id)?.full_name || profileById.get(log.actor_id)?.email || 'System'
  }));
  const analytics = {
    activeMembers: members.filter((member) => member.role === 'member' && member.is_active).length,
    totalProjects: board.projects.length,
    publishedProjects: board.projects.filter((project) => project.is_published).length,
    totalApplications: board.applications.length,
    pendingApplications: applicationsByStatus.pending || 0,
    totalPledges: (pledgesResult.data || []).filter((pledge) => pledge.status !== 'cancelled').length,
    pledgeTotalsByCurrency,
    applicationsByStatus,
    projectStageCounts,
    recentAuditLogs: auditLogs
  };
  res.set('Cache-Control', 'no-store');
  res.render('admin', {
    user: req.session.user,
    records,
    referenceEntries: referencesResult.data || [],
    sourceFiles: sourcesResult.data || [],
    members,
    campaignAds: adsResult.data || [],
    campaignAdsAvailable,
    analytics,
    recordFields: RECORD_FIELDS,
    sectors: SECTORS,
    categories: CATEGORIES,
    recordTypes: RECORD_TYPES,
    churchStatuses: CHURCH_STATUSES,
    fits: FITS,
    statuses: RECORD_STATUSES,
    jsonRecords: safeJson(records)
  });
}));

app.get('/admin/records/export.csv', requireRole('admin'), asyncRoute(async (req, res) => {
  const records = await loadRecords(req);
  const lines = [
    RECORD_FIELDS.map(csvEscape).join(','),
    ...records.map((record) => RECORD_FIELDS.map((field) => csvEscape(record[field])).join(','))
  ];
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="comboni-records.csv"',
    'Cache-Control': 'no-store'
  });
  res.send(`\uFEFF${lines.join('\r\n')}`);
}));

app.get('/api/admin/data/version', requireRole('admin'), asyncRoute(async (req, res) => {
  const [recordsResult, referencesResult, sourcesResult] = await Promise.all([
    db(req).from('records').select('id,updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false }).limit(1),
    db(req).from('funding_database_references').select('reference_key,updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false }).limit(1),
    db(req).from('funding_database_sources').select('source_key,updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false }).limit(1)
  ]);
  if (recordsResult.error) return res.status(400).json({ error: recordsResult.error.message });
  if (referencesResult.error) return res.status(400).json({ error: referencesResult.error.message });
  if (sourcesResult.error) return res.status(400).json({ error: sourcesResult.error.message });
  res.set('Cache-Control', 'no-store');
  res.json({
    records: {
      count: recordsResult.count || 0,
      latestUpdatedAt: recordsResult.data?.[0]?.updated_at || null
    },
    references: {
      count: referencesResult.count || 0,
      latestUpdatedAt: referencesResult.data?.[0]?.updated_at || null
    },
    sources: {
      count: sourcesResult.count || 0,
      latestUpdatedAt: sourcesResult.data?.[0]?.updated_at || null
    }
  });
}));

app.get('/admin/analytics/export.csv', requireRole('admin'), asyncRoute(async (req, res) => {
  const [board, profilesResult, pledgesResult] = await Promise.all([
    loadProjectBoard(req),
    db(req).from('profiles').select('role,is_active'),
    db(req).from('fundraising_pledges').select('amount,currency,status')
  ]);
  if (profilesResult.error) throw new Error(`Unable to export member analytics: ${profilesResult.error.message}`);
  if (pledgesResult.error) throw new Error(`Unable to export pledge analytics: ${pledgesResult.error.message}`);

  const rows = [
    ['Metric', 'Value'],
    ['Active members', (profilesResult.data || []).filter((profile) => profile.role === 'member' && profile.is_active).length],
    ['Projects', board.projects.length],
    ['Published projects', board.projects.filter((project) => project.is_published).length],
    ['Applications', board.applications.length],
    ['Pending applications', board.applications.filter((application) => application.status === 'pending').length],
    ['Non-cancelled pledges', (pledgesResult.data || []).filter((pledge) => pledge.status !== 'cancelled').length]
  ];
  const pledgeTotalsByCurrency = {};
  (pledgesResult.data || []).filter((pledge) => pledge.status !== 'cancelled').forEach((pledge) => {
    pledgeTotalsByCurrency[pledge.currency] = (pledgeTotalsByCurrency[pledge.currency] || 0) + Number(pledge.amount || 0);
  });
  Object.entries(pledgeTotalsByCurrency).forEach(([currency, amount]) => rows.push([`Pledged amount (${currency})`, amount.toFixed(2)]));
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="comboni-platform-analytics.csv"',
    'Cache-Control': 'no-store'
  });
  res.send(`\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}`);
}));

app.post('/api/auth/login', requireSupabase, asyncRoute(async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!email || !password) return res.status(400).json({ error: 'Enter your email and password.' });
  const client = createSupabaseClient(supabaseApiKey);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    const configurationError = /api key|invalid jwt|project/i.test(error.message || '');
    const connectionError = /fetch failed|network/i.test(error.message || '');
    if (configurationError || connectionError) {
      console.error('Supabase sign-in request failed:', error.message);
    }
    return res.status(configurationError || connectionError ? 503 : 401).json({
      error: configurationError
        ? 'Sign-in is unavailable because Supabase is not configured correctly. Contact the administrator.'
        : connectionError
          ? 'Sign-in is temporarily unavailable. Check your internet connection and try again.'
          : 'Email or password is incorrect.'
    });
  }
  const { data: profile, error: profileError } = await client.from('profiles')
    .select('id,email,full_name,role,is_active,must_change_password')
    .eq('id', data.user.id)
    .maybeSingle();
  if (profileError) {
    console.error('Unable to load account profile:', profileError.message);
    return res.status(503).json({ error: 'Your account could not be verified. Please try again.' });
  }
  if (!profile || !profile.is_active || !['admin', 'member', 'sponsor'].includes(profile.role)) {
    await client.auth.signOut();
    return res.status(403).json({ error: 'Your account is not active or is not authorized to use this platform.' });
  }
  req.session.regenerate((sessionError) => {
    if (sessionError) {
      console.error('Unable to rotate session after sign-in:', sessionError.message);
      return res.status(500).json({ error: 'Unable to start your session. Please try again.' });
    }
    req.session.user = profile;
    req.session.accessToken = data.session.access_token;
    req.session.refreshToken = data.session.refresh_token;
    req.session.save((saveError) => {
      if (saveError) {
        console.error('Unable to save signed-in session:', saveError.message);
        return res.status(500).json({ error: 'Unable to save your session. Please try again.' });
      }
      const redirect = profile.must_change_password
        ? '/login?password=change'
        : profile.role === 'admin' ? '/admin/dashboard'
          : profile.role === 'sponsor' ? '/sponsor/dashboard' : '/dashboard';
      res.json({ user: profile, redirect });
    });
  });
}));

app.post('/api/auth/accept-invitation', requireSupabase, asyncRoute(async (req, res) => {
  const accessToken = typeof req.body?.access_token === 'string' ? req.body.access_token : '';
  const refreshToken = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!accessToken || !refreshToken) {
    return res.status(400).json({ error: 'This invitation link is incomplete or has expired. Ask an administrator to send a new invitation.' });
  }
  if (password.length < 8) return res.status(400).json({ error: 'Choose a password with at least 8 characters.' });

  const client = createSupabaseClient(supabaseApiKey);
  const { error: sessionError } = await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (sessionError) return res.status(400).json({ error: 'This invitation link is invalid or has expired. Ask an administrator to send a new invitation.' });
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError || !userData.user) return res.status(400).json({ error: 'We could not verify this invitation. Ask an administrator to send a new one.' });
  const { error: passwordError } = await client.auth.updateUser({ password });
  if (passwordError) return res.status(400).json({ error: passwordError.message });

  const { data: profile, error: profileError } = await client.from('profiles')
    .select('email,is_active').eq('id', userData.user.id).maybeSingle();
  if (profileError || !profile?.is_active) {
    return res.status(403).json({ error: 'Your account is not active. Contact an administrator for access.' });
  }
  res.json({ message: 'Password created. Please sign in with your email address and new password.', email: profile.email });
}));

app.post('/api/auth/change-password', requireUser, asyncRoute(async (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword = typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';
  const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  if (password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: 'Choose a password between 12 and 128 characters.' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }
  if (!req.session.user.must_change_password) {
    if (!currentPassword) return res.status(400).json({ error: 'Enter your current password to change it.' });
    const verificationClient = createSupabaseClient(supabaseApiKey);
    const { error: currentPasswordError } = await verificationClient.auth.signInWithPassword({
      email: req.session.user.email,
      password: currentPassword
    });
    if (currentPasswordError) return res.status(400).json({ error: 'Current password is incorrect.' });
  }
  if (!adminClient) return res.status(503).json({ error: 'Password changes are unavailable. Contact the administrator.' });

  const { error: passwordError } = await db(req).auth.updateUser({ password });
  if (passwordError) return res.status(400).json({ error: passwordError.message });

  const { data: profile, error: profileError } = await adminClient.from('profiles')
    .update({ must_change_password: false })
    .eq('id', req.session.user.id)
    .select('id,email,full_name,role,is_active,must_change_password')
    .maybeSingle();
  if (profileError) {
    console.error('Password changed but first-login flag could not be cleared:', profileError.message);
    return res.status(503).json({ error: 'Your password changed, but account activation could not be completed. Contact the administrator.' });
  }
  if (!profile) return res.status(404).json({ error: 'Your member profile could not be found.' });

  req.session.user = profile;
  const auditWarning = await writeAuditEvent(req.session.user.id, 'password_changed', 'profile', req.session.user.id);
  req.session.save((saveError) => {
    if (saveError) {
      console.error('Unable to save session after password change:', saveError.message);
      return res.status(500).json({ error: 'Your password changed, but your session could not be updated. Please sign in again.' });
    }
    res.json({
      message: 'Password changed successfully.',
      ...(auditWarning ? { warning: auditWarning } : {}),
      redirect: '/dashboard'
    });
  });
}));

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy((error) => {
    if (error) return res.status(500).json({ error: 'Unable to sign out. Please try again.' });
    res.clearCookie('comboni.sid');
    res.json({ message: 'Signed out.' });
  });
});

app.post('/api/records/:id/favourite', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { error } = await db(req).from('favourites').upsert({
    user_id: req.session.user.id,
    record_id: req.params.id
  }, { onConflict: 'user_id,record_id', ignoreDuplicates: true });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ favourited: true });
}));

app.delete('/api/records/:id/favourite', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { error } = await db(req).from('favourites').delete()
    .eq('user_id', req.session.user.id)
    .eq('record_id', req.params.id);
  if (error) return res.status(400).json({ error: error.message });
  res.json({ favourited: false });
}));

app.put('/api/records/:id/note', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const note = req.body && req.body.note;
  if (typeof note !== 'string' || note.length > 5000) {
    return res.status(400).json({ error: 'Notes must be text with at most 5,000 characters.' });
  }
  if (!note.trim()) {
    const { error } = await db(req).from('private_notes').delete()
      .eq('user_id', req.session.user.id)
      .eq('record_id', req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ note: '' });
  }
  const { data, error } = await db(req).from('private_notes').upsert({
    user_id: req.session.user.id,
    record_id: req.params.id,
    note,
    updated_at: new Date().toISOString()
  }, { onConflict: 'user_id,record_id' }).select('note').single();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ note: data.note });
}));

app.post('/api/projects', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { project, error: validationError } = (() => {
    try { return { project: projectPayload(req.body) }; }
    catch (error) { return { error: error.message }; }
  })();
  if (validationError) return res.status(400).json({ error: validationError });
  const { data, error } = await db(req).from('project_ideas').insert({
    ...project,
    stage: 'Idea',
    funding_secured_usd: 0,
    created_by: req.session.user.id
  }).select().single();
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ project: data });
}));

app.put('/api/projects/:id', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { project, error: validationError } = (() => {
    try { return { project: projectPayload(req.body, true) }; }
    catch (error) { return { error: error.message }; }
  })();
  if (validationError) return res.status(400).json({ error: validationError });
  const { data, error } = await db(req).from('project_ideas')
    .update({ ...project, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Project not found or you cannot edit it.' });
  res.json({ project: data });
}));

app.put('/api/projects/:projectId/donors/:donorId', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const role = req.body && req.body.role;
  if (!['Suggested', 'Approached', 'Committed'].includes(role)) {
    return res.status(400).json({ error: 'Choose Suggested, Approached, or Committed.' });
  }
  const rawAmount = req.body && req.body.amount_usd;
  let amount = null;
  if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
    amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ error: 'Amount must be a non-negative number.' });
    }
  }
  const { data: record, error: recordError } = await db(req).from('records')
    .select('id,record_type,status')
    .eq('id', req.params.donorId)
    .maybeSingle();
  if (recordError) return res.status(400).json({ error: recordError.message });
  if (!record || record.record_type !== 'Funder' || record.status !== 'Active') {
    return res.status(404).json({ error: 'Active funder not found.' });
  }
  const { data, error } = await db(req).from('project_donors').upsert({
    project_id: req.params.projectId,
    donor_id: req.params.donorId,
    role,
    amount_usd: amount
  }, { onConflict: 'project_id,donor_id' }).select().single();
  if (error) return res.status(error.code === '42501' ? 403 : 400, { error: error.message });
  res.json({ donor: data });
}));

app.get('/api/project-board', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await loadProjectBoard(req));
}));

app.post('/api/projects/:id/applications', requireRole('member'), asyncRoute(async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length > 2000) {
    return res.status(400).json({ error: 'Your application message must be 2,000 characters or fewer.' });
  }
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,title,created_by,is_published')
    .eq('id', req.params.id)
    .maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  if (!project || !project.is_published || project.created_by === req.session.user.id) {
    return res.status(404).json({ error: 'This project is not open for applications.' });
  }

  const { data, error } = await db(req).from('project_applications').insert({
    project_id: project.id,
    applicant_id: req.session.user.id,
    message
  }).select('id,project_id,applicant_id,status,process_status,created_at').single();
  if (error?.code === '23505') {
    return res.status(409).json({ error: 'You have already applied to this project.' });
  }
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('applications');
  res.status(201).json({ application: data });
}));

app.patch('/api/admin/projects/:id/publication', requireRole('admin'), asyncRoute(async (req, res) => {
  const isPublished = req.body?.is_published;
  if (typeof isPublished !== 'boolean') {
    return res.status(400).json({ error: 'Choose whether to publish this project.' });
  }
  const { data, error } = await db(req).from('project_ideas')
    .update({ is_published: isPublished, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select('id,is_published')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Project not found.' });
  broadcastLiveUpdate('projects');
  res.json({ project: data });
}));

app.patch('/api/admin/project-applications/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const { status, process_status: processStatus } = req.body || {};
  const allowedStatuses = ['pending', 'approved', 'denied'];
  const allowedProcessStatuses = ['received', 'reviewing', 'interview', 'offer', 'completed'];
  if (!allowedStatuses.includes(status) || !allowedProcessStatuses.includes(processStatus)) {
    return res.status(400).json({ error: 'Choose a valid decision and process status.' });
  }
  const { data, error } = await db(req).from('project_applications')
    .update({ status, process_status: processStatus, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select('id,project_id,applicant_id,status,process_status,updated_at')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Application not found.' });
  broadcastLiveUpdate('applications');
  res.json({ application: data });
}));

app.get('/api/notifications', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { data, error } = await db(req).from('notifications')
    .select('id,title,message,kind,related_id,href,project_application_id,is_read,created_at')
    .eq('user_id', req.session.user.id)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return res.status(400).json({ error: error.message });
  res.json({ notifications: data || [] });
}));

app.patch('/api/notifications/:id/read', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const { data, error } = await db(req).from('notifications')
    .update({ is_read: true })
    .eq('id', req.params.id)
    .eq('user_id', req.session.user.id)
    .select('id,is_read')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Notification not found.' });
  res.json({ notification: data });
}));

app.patch('/api/profile', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (['full_name', 'organization', 'country', 'timezone'].some((field) =>
    body[field] !== undefined && typeof body[field] !== 'string')) {
    return res.status(400).json({ error: 'Profile fields must be text values.' });
  }
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const organization = typeof body.organization === 'string' ? body.organization.trim() : '';
  const country = typeof body.country === 'string' ? body.country.trim() : '';
  const timezone = typeof body.timezone === 'string' ? body.timezone.trim() : 'UTC';
  if (!fullName || fullName.length > 160) return res.status(400).json({ error: 'Enter a name between 1 and 160 characters.' });
  if (organization.length > 160 || country.length > 120 || timezone.length > 80) {
    return res.status(400).json({ error: 'Organization, country, or time zone is longer than allowed.' });
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    return res.status(400).json({ error: 'Choose a valid time zone.' });
  }
  const preference = body.notification_preferences?.in_app;
  if (typeof preference !== 'boolean') {
    return res.status(400).json({ error: 'Choose whether to receive in-app notifications.' });
  }
  const { data, error } = await db(req).from('profiles').update({
    full_name: fullName,
    organization: organization || null,
    country: country || null,
    timezone,
    notification_preferences: { in_app: preference, email: false }
  }).eq('id', req.session.user.id)
    .select('id,email,full_name,organization,country,timezone,notification_preferences,role,is_active,must_change_password')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Your profile could not be found.' });
  req.session.user = { ...req.session.user, ...data };
  res.json({ profile: data });
}));

app.get('/api/saved-searches', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data, error } = await db(req).from('saved_searches')
    .select('id,name,filters,created_at,updated_at')
    .eq('user_id', req.session.user.id)
    .order('updated_at', { ascending: false });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ saved_searches: data || [] });
}));

app.post('/api/saved-searches', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const supplied = req.body?.filters;
  if (!name || name.length > 80) return res.status(400).json({ error: 'Name this search (up to 80 characters).' });
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) {
    return res.status(400).json({ error: 'Search filters are invalid.' });
  }
  const allowedFields = new Set([
    'q', 'record_type', 'primary_category', 'church_status', 'country', 'sector',
    'fit', 'status', 'comboni_projects', 'case_relevant', 'ist_relevant', 'sort'
  ]);
  const filters = {};
  for (const [key, value] of Object.entries(supplied)) {
    if (!allowedFields.has(key) || typeof value !== 'string' || value.length > 200) {
      return res.status(400).json({ error: 'One or more search filters are invalid.' });
    }
    if (value) filters[key] = value;
  }
  const { data, error } = await db(req).from('saved_searches').insert({
    user_id: req.session.user.id,
    name,
    filters
  }).select('id,name,filters,created_at,updated_at').single();
  if (error?.code === '23505') return res.status(409).json({ error: 'You already have a saved search with that name.' });
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ saved_search: data });
}));

app.delete('/api/saved-searches/:id', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data, error } = await db(req).from('saved_searches').delete()
    .eq('id', req.params.id)
    .eq('user_id', req.session.user.id)
    .select('id')
    .maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Saved search not found.' });
  res.json({ deleted: true });
}));

app.get('/api/projects/:id/milestones', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,created_by,is_published').eq('id', req.params.id).maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  const { data, error } = await db(req).from('project_milestones')
    .select('id,project_id,title,description,due_date,status,position,created_at,updated_at')
    .eq('project_id', project.id).order('position').order('due_date');
  if (error) return res.status(400).json({ error: error.message });
  if (!adminClient) return res.status(503).json({ error: 'Project funding totals are unavailable without service-role configuration.' });
  const { data: pledges, error: pledgeError } = await adminClient.from('fundraising_pledges')
    .select('amount,currency,status').eq('project_id', project.id);
  if (pledgeError) return res.status(400).json({ error: pledgeError.message });
  const totals = {};
  (pledges || []).filter((pledge) => pledge.status !== 'cancelled').forEach((pledge) => {
    totals[pledge.currency] = (totals[pledge.currency] || 0) + Number(pledge.amount || 0);
  });
  res.json({
    milestones: data || [],
    can_manage: req.session.user.role === 'admin' || project.created_by === req.session.user.id,
    pledge_totals: Object.entries(totals).map(([currency, amount]) => ({ currency, amount }))
  });
}));

app.post('/api/projects/:id/milestones', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,created_by').eq('id', req.params.id).maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (req.session.user.role !== 'admin' && project.created_by !== req.session.user.id) {
    return res.status(403).json({ error: 'Only the project owner or an administrator can manage milestones.' });
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const dueDate = typeof req.body?.due_date === 'string' && req.body.due_date ? req.body.due_date : null;
  if (!title || title.length > 160) return res.status(400).json({ error: 'Milestone title must be between 1 and 160 characters.' });
  if (description.length > 2000) return res.status(400).json({ error: 'Milestone description must be 2,000 characters or fewer.' });
  if (dueDate && !isValidDateOnly(dueDate)) {
    return res.status(400).json({ error: 'Enter a valid milestone due date.' });
  }
  const { data, error } = await db(req).from('project_milestones').insert({
    project_id: project.id,
    created_by: req.session.user.id,
    title,
    description,
    due_date: dueDate
  }).select('*').single();
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('projects');
  res.status(201).json({ milestone: data });
}));

app.patch('/api/projects/:id/milestones/:milestoneId', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,created_by').eq('id', req.params.id).maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (req.session.user.role !== 'admin' && project.created_by !== req.session.user.id) {
    return res.status(403).json({ error: 'Only the project owner or an administrator can manage milestones.' });
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const status = req.body?.status;
  const dueDate = typeof req.body?.due_date === 'string' && req.body.due_date ? req.body.due_date : null;
  if (!title || title.length > 160 || description.length > 2000) {
    return res.status(400).json({ error: 'Enter a valid milestone title and description.' });
  }
  if (!['planned', 'in_progress', 'completed', 'blocked'].includes(status)) {
    return res.status(400).json({ error: 'Choose a valid milestone status.' });
  }
  if (dueDate && !isValidDateOnly(dueDate)) {
    return res.status(400).json({ error: 'Enter a valid milestone due date.' });
  }
  const { data, error } = await db(req).from('project_milestones').update({
    title, description, status, due_date: dueDate,
    completed_at: status === 'completed' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString()
  }).eq('id', req.params.milestoneId).eq('project_id', project.id).select('*').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Milestone not found.' });
  broadcastLiveUpdate('projects');
  res.json({ milestone: data });
}));

app.delete('/api/projects/:id/milestones/:milestoneId', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,created_by').eq('id', req.params.id).maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (req.session.user.role !== 'admin' && project.created_by !== req.session.user.id) {
    return res.status(403).json({ error: 'Only the project owner or an administrator can manage milestones.' });
  }
  const { data, error } = await db(req).from('project_milestones').delete()
    .eq('id', req.params.milestoneId).eq('project_id', project.id).select('id').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Milestone not found.' });
  broadcastLiveUpdate('projects');
  res.json({ deleted: true });
}));

app.get('/api/pledges', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { data, error } = await db(req).from('fundraising_pledges')
    .select('id,project_id,created_by,donor_name,donor_email,amount,currency,status,note,created_at,updated_at')
    .order('created_at', { ascending: false });
  if (error) return res.status(400).json({ error: error.message });
  const projectIds = [...new Set((data || []).map((pledge) => pledge.project_id))];
  if (projectIds.length && !adminClient) return res.status(503).json({ error: 'Pledge project details require the Supabase service-role key.' });
  const projectsResult = projectIds.length && adminClient
    ? await adminClient.from('project_ideas').select('id,title').in('id', projectIds)
    : { data: [], error: null };
  if (projectsResult.error) return res.status(400).json({ error: projectsResult.error.message });
  const titles = new Map((projectsResult.data || []).map((project) => [project.id, project.title]));
  if (titles.size !== projectIds.length) {
    return res.status(500).json({ error: 'Unable to resolve one or more pledge project names.' });
  }
  res.json({ pledges: (data || []).map((pledge) => ({
    ...pledge,
    project_title: titles.get(pledge.project_id)
  })) });
}));

app.post('/api/pledges', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  if ((body.note !== undefined && typeof body.note !== 'string')
    || (req.session.user.role === 'admin'
      && ((body.donor_name !== undefined && typeof body.donor_name !== 'string')
        || (body.donor_email !== undefined && typeof body.donor_email !== 'string')))) {
    return res.status(400).json({ error: 'Pledge fields must use the expected text format.' });
  }
  const amount = Number(body.amount);
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (typeof body.project_id !== 'string' || !body.project_id) {
    return res.status(400).json({ error: 'Choose a project for this pledge.' });
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999.99) {
    return res.status(400).json({ error: 'Enter a pledge amount greater than zero.' });
  }
  if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Enter a valid three-letter currency code.' });
  if (note.length > 1000) return res.status(400).json({ error: 'Pledge notes must be 1,000 characters or fewer.' });
  const { data: project, error: projectError } = await db(req).from('project_ideas')
    .select('id,is_published').eq('id', body.project_id).maybeSingle();
  if (projectError) return res.status(400).json({ error: projectError.message });
  const isAdmin = req.session.user.role === 'admin';
  const isSponsor = req.session.user.role === 'sponsor';
  if (!project || (!isAdmin && !isSponsor && !project.is_published)) {
    return res.status(404).json({ error: 'Choose a project available for fundraising.' });
  }
  if (isSponsor && !project.is_published) {
    const { data: assignment, error: assignmentError } = await db(req).from('sponsor_project_assignments')
      .select('project_id').eq('project_id', project.id).eq('sponsor_id', req.session.user.id).maybeSingle();
    if (assignmentError) return res.status(400).json({ error: assignmentError.message });
    if (!assignment) return res.status(404).json({ error: 'This project is not available for sponsorship.' });
  }

  const donorName = isAdmin && typeof body.donor_name === 'string'
    ? body.donor_name.trim() : isSponsor
      ? req.session.user.organization || req.session.user.full_name || req.session.user.email
      : req.session.user.full_name || req.session.user.email;
  const donorEmail = isAdmin && typeof body.donor_email === 'string'
    ? body.donor_email.trim().toLowerCase() : req.session.user.email;
  if (!donorName || donorName.length > 160 || donorEmail.length > 254
    || (donorEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmail))) {
    return res.status(400).json({ error: 'Enter a valid donor name and email address.' });
  }
  const allowedPledgeStatuses = ['pledged', 'confirmed', 'received', 'cancelled'];
  if (isAdmin && body.status !== undefined && !allowedPledgeStatuses.includes(body.status)) {
    return res.status(400).json({ error: 'Choose a valid initial pledge status.' });
  }
  const status = isAdmin ? body.status || 'pledged' : 'pledged';
  const { data, error } = await db(req).from('fundraising_pledges').insert({
    project_id: project.id,
    created_by: req.session.user.id,
    sponsor_id: isSponsor ? req.session.user.id : null,
    donor_name: donorName,
    donor_email: donorEmail,
    amount,
    currency,
    status,
    note
  }).select('*').single();
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('pledges');
  res.status(201).json({ pledge: data });
}));

app.patch('/api/admin/pledges/:id/status', requireRole('admin'), asyncRoute(async (req, res) => {
  const status = req.body?.status;
  if (!['pledged', 'confirmed', 'received', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Choose a valid pledge status.' });
  }
  const { data, error } = await db(req).from('fundraising_pledges').update({
    status, updated_at: new Date().toISOString()
  }).eq('id', req.params.id).select('id,status,updated_at').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Pledge not found.' });
  broadcastLiveUpdate('pledges');
  res.json({ pledge: data });
}));

app.get('/api/conversations', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ conversations: await loadConversationList(req) });
}));

app.post('/api/conversations', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Messaging requires the Supabase service-role key.' });
  const type = req.body?.type;
  if (!['project', 'direct'].includes(type)) return res.status(400).json({ error: 'Choose a project thread or a private message.' });
  const subjectInput = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
  if (subjectInput.length > 120) return res.status(400).json({ error: 'Message subject must be 120 characters or fewer.' });

  const userId = req.session.user.id;
  let projectId = null;
  let counterpartyId = null;
  let subject = subjectInput;
  let participantIds = [userId];
  let existing = null;

  if (type === 'project') {
    const { data: project, error } = await db(req).from('project_ideas')
      .select('id,title,created_by,is_published').eq('id', req.body?.project_id).maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!project || (req.session.user.role !== 'admin' && !project.is_published && project.created_by !== userId)) {
      return res.status(404).json({ error: 'Choose a project you are allowed to view.' });
    }
    projectId = project.id;
    subject = project.title;
    const { data: adminProfiles, error: adminError } = await adminClient.from('profiles')
      .select('id').eq('role', 'admin').eq('is_active', true);
    if (adminError) return res.status(400).json({ error: adminError.message });
    participantIds.push(project.created_by, ...(adminProfiles || []).map((profile) => profile.id));
    const { data: prior, error: priorError } = await adminClient.from('conversations')
      .select('id').eq('type', 'project').eq('project_id', projectId).eq('created_by', userId).maybeSingle();
    if (priorError) return res.status(400).json({ error: priorError.message });
    existing = prior;
  } else {
    const recipientId = typeof req.body?.recipient_id === 'string' ? req.body.recipient_id : '';
    const { data: recipient, error } = await adminClient.from('profiles')
      .select('id,role,is_active').eq('id', recipientId).maybeSingle();
    const expectedRole = req.session.user.role === 'admin' ? 'member' : 'admin';
    if (error) return res.status(400).json({ error: error.message });
    if (!recipient || !recipient.is_active || recipient.role !== expectedRole || recipient.id === userId) {
      return res.status(400).json({ error: 'Choose an active recipient with the correct account role.' });
    }
    counterpartyId = recipient.id;
    participantIds.push(counterpartyId);
    subject = subject || 'Private conversation';
    const { data: prior, error: priorError } = await adminClient.from('conversations')
      .select('id').eq('type', 'direct').eq('created_by', userId).eq('counterparty_id', counterpartyId).maybeSingle();
    if (priorError) return res.status(400).json({ error: priorError.message });
    if (prior) {
      existing = prior;
    } else {
      const { data: reverse, error: reverseError } = await adminClient.from('conversations')
        .select('id').eq('type', 'direct').eq('created_by', counterpartyId).eq('counterparty_id', userId).maybeSingle();
      if (reverseError) return res.status(400).json({ error: reverseError.message });
      existing = reverse;
    }
  }

  let conversation = existing;
  if (!conversation) {
    const { data, error } = await adminClient.from('conversations').insert({
      type, project_id: projectId, counterparty_id: counterpartyId, subject, created_by: userId
    }).select('id').single();
    if (error) return res.status(400).json({ error: error.message });
    conversation = data;
  }
  const participants = [...new Set(participantIds)].map((id) => ({
    conversation_id: conversation.id, user_id: id
  }));
  const { error: participantError } = await adminClient.from('conversation_participants')
    .upsert(participants, { onConflict: 'conversation_id,user_id', ignoreDuplicates: true });
  if (participantError) {
    if (!existing) {
      const { error: cleanupError } = await adminClient.from('conversations').delete().eq('id', conversation.id);
      if (cleanupError) {
        console.error('Unable to clean up conversation after participant setup failed:', cleanupError.message);
      }
    }
    return res.status(400).json({ error: participantError.message });
  }
  broadcastLiveUpdate('messages');
  res.status(existing ? 200 : 201).json({ conversation_id: conversation.id });
}));

app.get('/api/conversations/:id/messages', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const { data: membership, error: membershipError } = await db(req).from('conversation_participants')
    .select('conversation_id').eq('conversation_id', req.params.id)
    .eq('user_id', req.session.user.id).maybeSingle();
  if (membershipError) return res.status(400).json({ error: membershipError.message });
  if (!membership) return res.status(404).json({ error: 'Conversation not found.' });
  const { data, error } = await db(req).from('messages')
    .select('id,conversation_id,sender_id,body,created_at')
    .eq('conversation_id', req.params.id).order('created_at').limit(200);
  if (error) return res.status(400).json({ error: error.message });
  const senderIds = [...new Set((data || []).map((message) => message.sender_id))];
  const profilesResult = senderIds.length && adminClient
    ? await adminClient.from('profiles').select('id,full_name,email').in('id', senderIds)
    : { data: [], error: null };
  if (profilesResult.error) return res.status(400).json({ error: profilesResult.error.message });
  const namesById = new Map((profilesResult.data || []).map((profile) => [profile.id, profile.full_name || profile.email]));
  res.json({ messages: (data || []).map((message) => ({
    ...message,
    sender_name: namesById.get(message.sender_id) || 'Member',
    is_mine: message.sender_id === req.session.user.id
  })) });
}));

app.patch('/api/conversations/:id/read', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const { data, error } = await db(req).from('conversation_participants').update({
    last_read_at: new Date().toISOString()
  }).eq('conversation_id', req.params.id).eq('user_id', req.session.user.id)
    .select('conversation_id,last_read_at').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Conversation not found.' });
  res.json({ read_at: data.last_read_at });
}));

app.post('/api/conversations/:id/messages', requireRole('member', 'admin', 'sponsor'), asyncRoute(async (req, res) => {
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!body || body.length > 4000) return res.status(400).json({ error: 'Message must be between 1 and 4,000 characters.' });
  const { data: membership, error: membershipError } = await db(req).from('conversation_participants')
    .select('conversation_id').eq('conversation_id', req.params.id)
    .eq('user_id', req.session.user.id).maybeSingle();
  if (membershipError) return res.status(400).json({ error: membershipError.message });
  if (!membership) return res.status(404).json({ error: 'Conversation not found.' });
  const { data, error } = await db(req).from('messages').insert({
    conversation_id: req.params.id,
    sender_id: req.session.user.id,
    body
  }).select('id,conversation_id,sender_id,body,created_at').single();
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('messages');
  res.status(201).json({ message: data });
}));

app.post('/api/admin/records/preview', requireRole('admin'), upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a CSV or Excel file.' });
    const extension = path.extname(req.file.originalname).toLowerCase();
    if (!['.csv', '.xlsx'].includes(extension)) {
      return res.status(400).json({ error: 'Upload a CSV or XLSX file.' });
    }
    const { headers, rows } = await parseWorkbook(req.file.buffer, extension);
    res.json({
      headers,
      rows: rows.slice(0, 10).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? '']))),
      rowCount: rows.length,
      fields: RECORD_FIELDS
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/records/import', requireRole('admin'), upload.single('file'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to enable imports.' });
  if (!req.file) return res.status(400).json({ error: 'Choose a CSV or Excel file.' });
  const extension = path.extname(req.file.originalname).toLowerCase();
  if (!['.csv', '.xlsx'].includes(extension)) {
    return res.status(400).json({ error: 'Upload a CSV or XLSX file.' });
  }
  let mapping;
  try {
    mapping = JSON.parse(req.body.mapping || '{}');
  } catch {
    return res.status(400).json({ error: 'The column mapping is invalid.' });
  }
  const { headers, rows } = await parseWorkbook(req.file.buffer, extension);
  let records;
  try {
    records = mapImportRows(headers, rows, mapping, req.session.user.id);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  if (!records.length) return res.status(400).json({ error: 'The file does not contain any data rows.' });
  const duplicateIds = records
    .map((record) => record.id)
    .filter((id, index, ids) => ids.indexOf(id) !== index);
  if (duplicateIds.length) {
    return res.status(400).json({
      error: `Import contains duplicate record ID${duplicateIds.length === 1 ? '' : 's'}: ${[...new Set(duplicateIds)].join(', ')}.`
    });
  }
  const { error } = await adminClient.from('records').upsert(records, { onConflict: 'id' });
  if (error) return res.status(400).json({ error: `Import failed: ${error.message}` });
  broadcastLiveUpdate('records');
  res.json({ imported: records.length, message: `${records.length} records imported or updated.` });
}));

app.post('/api/admin/records', requireRole('admin'), asyncRoute(async (req, res) => {
  const { record, error: validationError } = (() => {
    try { return { record: recordFromInput(req.body, req.session.user.id) }; }
    catch (error) { return { error: error.message }; }
  })();
  if (validationError) return res.status(400).json({ error: validationError });
  const { data, error } = await db(req).from('records').insert(record).select().single();
  if (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: `A funding record with ID "${record.id}" already exists. Edit that record or use a new ID.` });
    }
    return res.status(400).json({ error: error.message });
  }
  broadcastLiveUpdate('records');
  res.status(201).json({ record: data });
}));

app.put('/api/admin/records/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const { record, error: validationError } = (() => {
    try { return { record: recordFromInput(req.body, req.session.user.id, req.params.id) }; }
    catch (error) { return { error: error.message }; }
  })();
  if (validationError) return res.status(400).json({ error: validationError });
  const { data, error } = await db(req).from('records')
    .update(record)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('records');
  res.json({ record: data });
}));

app.delete('/api/admin/records/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const { error } = await db(req).from('records').delete().eq('id', req.params.id);
  if (error) return res.status(400).json({ error: error.message });
  broadcastLiveUpdate('records');
  res.json({ deleted: req.params.id });
}));

app.post('/api/admin/campaign-ads', requireRole('admin'), asyncRoute(async (req, res) => {
  let campaign;
  try { campaign = campaignAdFromInput(req.body, req.session.user.id); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const { data, error } = await db(req).from('campaign_ads').insert(campaign).select().single();
  if (isCampaignAdsTableUnavailable(error)) {
    return res.status(503).json({ error: campaignAdsSchemaMessage() });
  }
  if (error) return res.status(400).json({ error: error.message });
  broadcastCampaignAdsChanged();
  res.status(201).json({ campaign: data });
}));

app.patch('/api/admin/campaign-ads/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const published = req.body?.is_published;
  if (typeof published !== 'boolean') return res.status(400).json({ error: 'Choose whether to publish this campaign.' });
  const { data, error } = await db(req).from('campaign_ads')
    .update({ is_published: published, updated_at: new Date().toISOString() })
    .eq('id', req.params.id).select('id,is_published').maybeSingle();
  if (isCampaignAdsTableUnavailable(error)) {
    return res.status(503).json({ error: campaignAdsSchemaMessage() });
  }
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Campaign not found.' });
  broadcastCampaignAdsChanged();
  res.json({ campaign: data });
}));

app.delete('/api/admin/campaign-ads/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const { error } = await db(req).from('campaign_ads').delete().eq('id', req.params.id);
  if (isCampaignAdsTableUnavailable(error)) {
    return res.status(503).json({ error: campaignAdsSchemaMessage() });
  }
  if (error) return res.status(400).json({ error: error.message });
  broadcastCampaignAdsChanged();
  res.json({ deleted: req.params.id });
}));

app.get('/api/campaign-ads/live', requireRole('member', 'admin'), asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const campaigns = await loadLiveCampaignAds(req);
  res.json({ campaignAds: campaigns.campaignAds, available: campaigns.available });
}));

app.get('/api/campaign-ads/events', requireRole('member', 'admin'), (req, res) => {
  req.session.save((error) => {
    if (error) {
      console.error('Unable to save session for campaign ad updates:', error.message);
      return res.status(500).json({ error: 'Unable to start campaign updates. Please try again.' });
    }
    res.set({
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    res.write(`event: campaign-ads-connection\ndata: ${JSON.stringify({ connected: campaignAdsRealtimeConnected })}\n\n`);
    campaignAdEventStreams.add(res);

    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
    res.on('close', () => {
      clearInterval(heartbeat);
      campaignAdEventStreams.delete(res);
    });
  });
});

app.get('/api/live/events', requireRole('member', 'admin', 'sponsor'), (req, res) => {
  req.session.save((error) => {
    if (error) {
      console.error('Unable to save session for live updates:', error.message);
      return res.status(500).json({ error: 'Unable to start live updates. Please try again.' });
    }
    res.set({
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    res.write(`event: live-connection\ndata: ${JSON.stringify({ connected: campaignAdsRealtimeConnected })}\n\n`);
    liveUpdateEventStreams.add(res);

    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
    res.on('close', () => {
      clearInterval(heartbeat);
      liveUpdateEventStreams.delete(res);
    });
  });
});

app.post('/api/admin/sponsors', requireRole('admin'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to create sponsor accounts.' });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
  const organization = typeof req.body?.organization === 'string' ? req.body.organization.trim() : '';
  const country = typeof req.body?.country === 'string' ? req.body.country.trim() : '';
  const temporaryPassword = typeof req.body?.temporary_password === 'string' ? req.body.temporary_password : '';
  if (!fullName || fullName.length > 160) return res.status(400).json({ error: 'Enter a name with at most 160 characters.' });
  if (!organization || organization.length > 160) return res.status(400).json({ error: 'Enter an organization with at most 160 characters.' });
  if (country.length > 100) return res.status(400).json({ error: 'Country must be 100 characters or fewer.' });
  if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
    return res.status(400).json({ error: 'Temporary passwords must be between 12 and 128 characters.' });
  }
  if (temporaryPassword !== req.body?.confirm_temporary_password) {
    return res.status(400).json({ error: 'Temporary passwords do not match.' });
  }
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { comboni_admin_created_sponsor: true }
  });
  if (error) return res.status(400).json({ error: error.message });
  const { error: profileError } = await adminClient.from('profiles').upsert({
    id: data.user.id,
    email,
    full_name: fullName,
    organization,
    country: country || null,
    role: 'sponsor',
    is_active: true,
    must_change_password: true
  }, { onConflict: 'id' });
  if (profileError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(data.user.id);
    if (cleanupError) console.error('Unable to clean up sponsor after profile setup failed:', cleanupError.message);
    console.error('Unable to initialize new sponsor profile:', profileError.message);
    return res.status(500).json({ error: 'The sponsor account could not be activated. Please try again or contact the administrator.' });
  }
  const auditWarning = await writeAuditEvent(req.session.user.id, 'sponsor_created', 'profile', data.user.id);
  broadcastLiveUpdate('sponsors');
  res.status(201).json({
    message: `Sponsor account created for ${email}. Share the temporary password securely; it must be changed at first sign-in.`,
    ...(auditWarning ? { warning: auditWarning } : {})
  });
}));

app.patch('/api/admin/sponsors/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const isActive = req.body?.is_active;
  if (typeof isActive !== 'boolean') return res.status(400).json({ error: 'Choose an active or inactive state.' });
  if (req.params.id === req.session.user.id && !isActive) return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to manage sponsor accounts.' });
  const { data, error } = await adminClient.from('profiles').update({ is_active: isActive })
    .eq('id', req.params.id).eq('role', 'sponsor').select('id,email,is_active').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Sponsor not found.' });
  const auditWarning = await writeAuditEvent(req.session.user.id, isActive ? 'sponsor_activated' : 'sponsor_deactivated', 'profile', data.id);
  broadcastLiveUpdate('sponsors');
  res.json({ sponsor: data, ...(auditWarning ? { warning: auditWarning } : {}) });
}));

app.patch('/api/admin/sponsor-opportunities/:id/review', requireRole('admin'), asyncRoute(async (req, res) => {
  const status = req.body?.status;
  const adminNote = typeof req.body?.admin_note === 'string' ? req.body.admin_note.trim() : '';
  if (!['published', 'rejected', 'closed'].includes(status)) {
    return res.status(400).json({ error: 'Choose publish, reject, or close for this opportunity.' });
  }
  if (adminNote.length > 1000) return res.status(400).json({ error: 'Review notes must be 1,000 characters or fewer.' });
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to review sponsor opportunities.' });
  const { data, error } = await adminClient.from('sponsor_opportunities').update({
    status,
    admin_note: status === 'published' ? '' : adminNote,
    reviewed_by: req.session.user.id,
    reviewed_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }).eq('id', req.params.id).select('id,sponsor_id,status,admin_note,updated_at').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Opportunity not found.' });
  const auditWarning = await writeAuditEvent(req.session.user.id, `sponsor_opportunity_${status}`, 'sponsor_opportunity', data.id);
  broadcastLiveUpdate('sponsors');
  res.json({ opportunity: data, ...(auditWarning ? { warning: auditWarning } : {}) });
}));

app.post('/api/admin/sponsor-assignments', requireRole('admin'), asyncRoute(async (req, res) => {
  const sponsorId = typeof req.body?.sponsor_id === 'string' ? req.body.sponsor_id : '';
  const projectId = typeof req.body?.project_id === 'string' ? req.body.project_id : '';
  const adminNote = typeof req.body?.admin_note === 'string' ? req.body.admin_note.trim() : '';
  if (!sponsorId || !projectId) return res.status(400).json({ error: 'Choose both a sponsor and a project.' });
  if (adminNote.length > 500) return res.status(400).json({ error: 'Assignment notes must be 500 characters or fewer.' });
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to manage project assignments.' });
  const [sponsorResult, projectResult] = await Promise.all([
    adminClient.from('profiles').select('id').eq('id', sponsorId).eq('role', 'sponsor').eq('is_active', true).maybeSingle(),
    adminClient.from('project_ideas').select('id').eq('id', projectId).maybeSingle()
  ]);
  if (sponsorResult.error) return res.status(400).json({ error: sponsorResult.error.message });
  if (projectResult.error) return res.status(400).json({ error: projectResult.error.message });
  if (!sponsorResult.data) return res.status(404).json({ error: 'Active sponsor not found.' });
  if (!projectResult.data) return res.status(404).json({ error: 'Project not found.' });
  const { data, error } = await adminClient.from('sponsor_project_assignments').upsert({
    sponsor_id: sponsorId,
    project_id: projectId,
    assigned_by: req.session.user.id,
    admin_note: adminNote
  }, { onConflict: 'sponsor_id,project_id' }).select('*').single();
  if (error) return res.status(400).json({ error: error.message });
  const auditWarning = await writeAuditEvent(req.session.user.id, 'sponsor_project_assigned', 'project', projectId);
  broadcastLiveUpdate('sponsors');
  broadcastLiveUpdate('projects');
  res.status(201).json({ assignment: data, ...(auditWarning ? { warning: auditWarning } : {}) });
}));

app.delete('/api/admin/sponsor-assignments/:sponsorId/:projectId', requireRole('admin'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to manage project assignments.' });
  const { data, error } = await adminClient.from('sponsor_project_assignments').delete()
    .eq('sponsor_id', req.params.sponsorId).eq('project_id', req.params.projectId)
    .select('sponsor_id,project_id').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Project assignment not found.' });
  const auditWarning = await writeAuditEvent(req.session.user.id, 'sponsor_project_unassigned', 'project', data.project_id);
  broadcastLiveUpdate('sponsors');
  broadcastLiveUpdate('projects');
  res.json({ removed: true, ...(auditWarning ? { warning: auditWarning } : {}) });
}));

app.post('/api/admin/members/invite', requireRole('admin'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to invite members.' });
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  const fullName = typeof req.body.full_name === 'string' ? req.body.full_name.trim() : '';
  if (fullName.length > 160) return res.status(400).json({ error: 'Name must be 160 characters or fewer.' });
  const inviteOptions = { data: { role: 'member', full_name: fullName } };
  if (process.env.APP_URL) inviteOptions.redirectTo = new URL('/login', process.env.APP_URL).toString();
  const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email, inviteOptions);
  if (error) return res.status(400).json({ error: error.message });
  const { error: profileError } = await adminClient.from('profiles').upsert({
    id: data.user.id,
    email,
    full_name: fullName,
    role: 'member',
    is_active: true
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (profileError) {
    console.error('Invitation sent but member profile setup failed:', profileError.message);
    return res.status(500).json({ error: 'The invitation was sent, but the member profile could not be initialized.' });
  }
  const auditWarning = await writeAuditEvent(req.session.user.id, 'member_invited', 'profile', data.user.id);
  res.status(201).json({
    message: `Invitation sent to ${email}.`,
    ...(auditWarning ? { warning: auditWarning } : {})
  });
}));

app.post('/api/admin/members', requireRole('admin'), asyncRoute(async (req, res) => {
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to create member accounts.' });

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
  if (fullName.length > 160) return res.status(400).json({ error: 'Name must be 160 characters or fewer.' });
  const temporaryPassword = typeof req.body?.temporary_password === 'string' ? req.body.temporary_password : '';
  if (temporaryPassword.length < 12 || temporaryPassword.length > 128) {
    return res.status(400).json({ error: 'Temporary passwords must be between 12 and 128 characters.' });
  }
  if (temporaryPassword !== req.body?.confirm_temporary_password) {
    return res.status(400).json({ error: 'Temporary passwords do not match.' });
  }

  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { comboni_admin_created_member: true }
  });
  if (error) return res.status(400).json({ error: error.message });

  const { error: profileError } = await adminClient.from('profiles').upsert({
    id: data.user.id,
    email,
    full_name: fullName,
    role: 'member',
    is_active: true,
    must_change_password: true
  }, { onConflict: 'id' });
  if (profileError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(data.user.id);
    if (cleanupError) {
      console.error('Unable to clean up member after profile setup failed:', cleanupError.message);
    }
    console.error('Unable to initialize new member profile:', profileError.message);
    return res.status(500).json({ error: 'The member account could not be activated. Please try again or contact the administrator.' });
  }

  const auditWarning = await writeAuditEvent(req.session.user.id, 'member_created', 'profile', data.user.id);
  res.status(201).json({
    message: `Member account created for ${email}. Share the temporary password securely; it must be changed at first sign-in.`,
    ...(auditWarning ? { warning: auditWarning } : {})
  });
}));

app.patch('/api/admin/members/:id', requireRole('admin'), asyncRoute(async (req, res) => {
  const isActive = req.body && req.body.is_active;
  if (typeof isActive !== 'boolean') return res.status(400).json({ error: 'Choose an active or inactive state.' });
  if (req.params.id === req.session.user.id && !isActive) {
    return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  }
  if (!adminClient) return res.status(503).json({ error: 'Set SUPABASE_SERVICE_ROLE_KEY to manage members.' });
  const { data, error } = await adminClient.from('profiles').update({ is_active: isActive })
    .eq('id', req.params.id).eq('role', 'member').select('id,email,is_active').maybeSingle();
  if (error) return res.status(400).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Member not found.' });
  const auditWarning = await writeAuditEvent(req.session.user.id, isActive ? 'member_activated' : 'member_deactivated', 'profile', data.id);
  res.json({ member: data, ...(auditWarning ? { warning: auditWarning } : {}) });
}));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error('Unhandled request error:', error.message);
  const isInvalidJson = error.type === 'entity.parse.failed';
  const isTooLarge = error.code === 'LIMIT_FILE_SIZE' || error.type === 'entity.too.large';
  const status = isInvalidJson ? 400 : isTooLarge ? 413 : 500;
  if (req.path.startsWith('/api/')) {
    const message = isInvalidJson
      ? 'Request body must be valid JSON.'
      : error.code === 'LIMIT_FILE_SIZE'
      ? 'The upload exceeds the 10 MB limit.'
      : isTooLarge
        ? 'Request body exceeds the allowed size.'
      : 'An unexpected server error occurred.';
    return res.status(status).json({ error: message });
  }
  res.status(status).render('error', {
    user: req.session?.user || null,
    message: 'An unexpected error occurred. Please try again.'
  });
});

let realtimeChannel = null;
let realtimeReconnectTimer = null;
let realtimeStableTimer = null;
let realtimeRetryAttempt = 0;
let realtimeIssueReported = false;
const realtimeStableDuration = 60000;

function clearRealtimeStableTimer() {
  if (!realtimeStableTimer) return;
  clearTimeout(realtimeStableTimer);
  realtimeStableTimer = null;
}

function scheduleRealtimeReconnect(channel, status, error) {
  setCampaignAdsRealtimeConnected(false);
  clearRealtimeStableTimer();
  if (!realtimeIssueReported) {
    console.warn(`Supabase Realtime ${status}: ${error?.message || 'transport unavailable'}. The Supabase client will retry automatically; live-update polling remains active.`);
    realtimeIssueReported = true;
  }
  if (status !== 'CLOSED' || realtimeReconnectTimer) return;

  const delay = Math.min(30000, 1000 * (2 ** Math.min(realtimeRetryAttempt, 5)));
  realtimeRetryAttempt += 1;
  console.warn(`Supabase Realtime channel closed. Recreating it in ${delay / 1000}s; live-update polling remains active.`);
  realtimeReconnectTimer = setTimeout(() => {
    realtimeReconnectTimer = null;
    if (realtimeChannel !== channel) return;
    realtimeChannel = null;
    connectRealtime();
  }, delay);
}

function connectRealtime() {
  if (!adminClient) return;
  const channel = adminClient.channel('comboni-live-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'campaign_ads' }, () => {
      broadcastCampaignAdsChanged();
      broadcastLiveUpdate('campaigns');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, () => {
      broadcastLiveUpdate('records');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'funding_database_references' }, () => {
      broadcastLiveUpdate('records');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'funding_database_sources' }, () => {
      broadcastLiveUpdate('records');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'project_ideas' }, () => {
      broadcastLiveUpdate('projects');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'project_applications' }, () => {
      broadcastLiveUpdate('applications');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
      broadcastLiveUpdate('notifications');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'project_milestones' }, () => {
      broadcastLiveUpdate('projects');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'fundraising_pledges' }, () => {
      broadcastLiveUpdate('pledges');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sponsor_opportunities' }, () => {
      broadcastLiveUpdate('sponsors');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sponsor_opportunity_applications' }, () => {
      broadcastLiveUpdate('sponsors');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sponsor_project_assignments' }, () => {
      broadcastLiveUpdate('sponsors');
      broadcastLiveUpdate('projects');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, () => {
      broadcastLiveUpdate('messages');
    });
  realtimeChannel = channel;
  channel.subscribe((status, error) => {
    if (channel !== realtimeChannel) return;
    if (status === 'SUBSCRIBED') {
      setCampaignAdsRealtimeConnected(true);
      if (realtimeReconnectTimer) {
        clearTimeout(realtimeReconnectTimer);
        realtimeReconnectTimer = null;
      }
      clearRealtimeStableTimer();
      realtimeStableTimer = setTimeout(() => {
        realtimeStableTimer = null;
        if (channel === realtimeChannel) {
          realtimeRetryAttempt = 0;
          realtimeIssueReported = false;
        }
      }, realtimeStableDuration);
    } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
      scheduleRealtimeReconnect(channel, status, error);
    }
  });
}

app.listen(port, () => {
  console.log(`Donors and Funding Opportunity listening on http://localhost:${port}`);
  if (adminClient) {
    connectRealtime();
  } else {
    console.warn('Supabase live subscriptions need a valid SUPABASE_SERVICE_ROLE_KEY; the browser will continue with polling.');
  }
  if (!supabaseReady) {
    const missing = [];
    if (!isConfiguredValue(process.env.SUPABASE_URL)) missing.push('SUPABASE_URL');
    if (!supabaseApiKey) missing.push('SUPABASE_ANON_KEY or PUBLIC_KEY');
    console.warn(`Supabase sign-in is disabled; set valid ${missing.join(' and ')} values.`);
  }
});
