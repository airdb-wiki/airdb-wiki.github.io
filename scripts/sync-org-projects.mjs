import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = path.join(rootDir, 'src', 'data', 'org-projects.json');

const ORG = process.env.WIKI_GITHUB_ORG || 'airdb-wiki';
const SITE_ORIGIN = (process.env.WIKI_SITE_ORIGIN || 'https://airdb.wiki').replace(/\/+$/, '');
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

const EXCLUDED_REPOS = new Set(['.github', `${ORG}.github.io`, 'images']);
const BACKUP_PATTERN = /([-_](bak|backup))$/i;

const localOnly = process.argv.includes('--local');
const snapshot = fs.existsSync(outputPath) ? JSON.parse(fs.readFileSync(outputPath, 'utf8')) : null;
const previous = new Map((snapshot?.org === ORG ? snapshot.projects : []).map((p) => [p.name, p]));

const KNOWN_TOOLS = {
	'it-tools': {
		title: 'IT-Tools',
		description: '面向开发者的在线实用工具集合（编解码、哈希、格式转换、网络工具等）',
		descriptionEn: 'Handy online utilities for developers — encoding, hashing, formatting, networking, and more.',
	},
	redoc: {
		title: 'Redoc API Docs',
		description: 'OpenAPI / Swagger 接口规范在线预览与文档门户',
		descriptionEn: 'Interactive OpenAPI / Swagger API specification viewer and documentation portal.',
	},
};

function normalizeBase(base, fallbackName) {
	const raw = base || `/${fallbackName}/`;
	const trimmed = raw.replace(/^\/+|\/+$/g, '');
	return `/${trimmed}/`;
}

function makeHeaders(accept = 'application/vnd.github+json') {
	const headers = {
		Accept: accept,
		'User-Agent': 'airdb-wiki-portal-sync',
	};
	if (TOKEN) {
		headers.Authorization = `Bearer ${TOKEN}`;
	}
	return headers;
}

async function fetchJson(url) {
	const res = await fetch(url, { headers: makeHeaders() });
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} for ${url}`);
	}
	return res.json();
}

async function fetchDocsJson(org, repoName, defaultBranch) {
	const branch = defaultBranch || 'main';
	const url = `https://raw.githubusercontent.com/${org}/${repoName}/${branch}/docs.json`;
	const res = await fetch(url, { headers: { 'User-Agent': 'airdb-wiki-portal-sync' }, signal: AbortSignal.timeout(12000) });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
	return res.json();
}

function projectDetails(name, config, fallback) {
	const base = normalizeBase(config?.base, name);
	const docsUrl = `${SITE_ORIGIN}${base}`;
	const localizedUrls = {};
	for (const [key, locale] of Object.entries(config?.locales ?? {})) {
		const slug = key === 'root' ? config.rootLocalePath : key;
		if (locale.lang && slug) localizedUrls[locale.lang] = `${docsUrl}${slug}/`;
	}
	return {
		title: config?.title || fallback.title,
		description: config?.description || fallback.description,
		base,
		docsUrl,
		localizedUrls,
		repoUrl: config?.github || fallback.repoUrl,
	};
}

// Only read known public repositories. Never publish an unrelated local checkout.
function refreshLocalProjects() {
	if (!previous.size) throw new Error('Run the GitHub sync first to discover public projects.');
	const updated = [];
	for (const [name, project] of previous) {
		const file = path.resolve(rootDir, '..', name, 'docs.json');
		if (!fs.existsSync(file)) continue;
		const config = JSON.parse(fs.readFileSync(file, 'utf8'));
		Object.assign(project, projectDetails(name, config, project));
		updated.push(name);
	}
	if (!updated.length) throw new Error('No sibling project configurations found.');
	// Keep the timestamp of the last GitHub sync.
	fs.writeFileSync(outputPath, JSON.stringify(snapshot, null, 2) + '\n');
	console.log(`[sync-org-projects] Refreshed locally: ${updated.join(', ')}`);
}

function prettifyName(name) {
	return name
		.replace(/[-_]+/g, ' ')
		.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function main() {
	if (localOnly) return refreshLocalProjects();
	console.log(`[sync-org-projects] Fetching repositories from github.com/${ORG}...`);

	const repos = [];
	for (let page = 1; page <= 5; page++) {
		const batch = await fetchJson(
			`https://api.github.com/orgs/${ORG}/repos?type=public&sort=pushed&per_page=100&page=${page}`,
		);
		if (!Array.isArray(batch) || batch.length === 0) break;
		repos.push(...batch);
		if (batch.length < 100) break;
	}

	const candidates = repos.filter((repo) => {
		if (repo.private || repo.archived) return false;
		if (EXCLUDED_REPOS.has(repo.name)) return false;
		if (BACKUP_PATTERN.test(repo.name)) return false;
		return true;
	});

	const projects = [];
	const tools = [];

	await Promise.all(
		candidates.map(async (repo) => {
			const topics = Array.isArray(repo.topics) ? repo.topics : [];
			const isTool = Boolean(KNOWN_TOOLS[repo.name]) || topics.includes('wiki-tool') || topics.includes('airdb-tool');

			if (isTool) {
				const preset = KNOWN_TOOLS[repo.name] || {};
				const base = normalizeBase(null, repo.name);
				tools.push({
					name: repo.name,
					title: preset.title || prettifyName(repo.name),
					description: repo.description || preset.description || `${repo.name} online tool`,
					descriptionEn: preset.descriptionEn || repo.description || `${prettifyName(repo.name)} developer utility`,
					base,
					docsUrl: `${SITE_ORIGIN}${base}`,
					repoUrl: repo.html_url,
					wikiRepoUrl: repo.html_url,
					pushedAt: repo.pushed_at,
					topics,
				});
				return;
			}

			// Probe docs.json for shared-engine documentation sites (or explicit wiki-project topic)
			const cached = previous.get(repo.name);
			if (!repo.has_pages && !topics.includes('wiki-project') && !cached) return;
			let docsJson;
			try {
				docsJson = await fetchDocsJson(ORG, repo.name, repo.default_branch);
			} catch (error) {
				if (!cached) throw error;
				console.warn(`[sync-org-projects] Keeping ${repo.name}: ${error.message}`);
				projects.push(cached);
				return;
			}
			if (docsJson || topics.includes('wiki-project')) {
				projects.push({
					name: repo.name,
					...projectDetails(repo.name, docsJson, {
						title: `${prettifyName(repo.name)} Docs`,
						description: repo.description || `${prettifyName(repo.name)} documentation`,
						repoUrl: repo.html_url,
					}),
					wikiRepoUrl: repo.html_url,
					pushedAt: repo.pushed_at,
					stars: repo.stargazers_count || 0,
					topics,
				});
			}
		}),
	);

	projects.sort((a, b) => new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime());
	tools.sort((a, b) => a.name.localeCompare(b.name));

	const payload = {
		org: ORG,
		orgUrl: `https://github.com/${ORG}`,
		syncedAt: new Date().toISOString(),
		projects,
		tools,
	};

	fs.mkdirSync(path.dirname(outputPath), { recursive: true });
	fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
	console.log(
		`[sync-org-projects] Wrote ${projects.length} projects (${projects.map((p) => p.name).join(', ')}) and ${tools.length} tools (${tools.map((t) => t.name).join(', ')}) to src/data/org-projects.json`,
	);
}

main().catch((err) => {
	if (!localOnly && previous.size) {
		console.warn(`[sync-org-projects] Warning: sync failed (${err.message}); keeping existing snapshot at ${outputPath}`);
		process.exit(0);
	}
	console.error(`[sync-org-projects] Fatal: sync failed and no fallback snapshot exists:`, err);
	process.exit(1);
});
