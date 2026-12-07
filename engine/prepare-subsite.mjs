import fs from 'node:fs';
import path from 'node:path';

const MARKDOWN_EXTS = new Set(['.md', '.mdx']);
const IGNORED_DIRS = new Set(['.git', '.github', 'node_modules', 'dist', '.astro', '.subsite-build']);

function toPosix(p) {
	return p.split(path.sep).join('/');
}

export function normalizeBase(base) {
	if (!base || base === '/') return '/';
	const trimmed = base.replace(/^\/+|\/+$/g, '');
	return `/${trimmed}/`;
}

function stripInlineMarkdown(text) {
	return text
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/[`*_~]/g, '')
		.trim();
}

function prettifyName(name) {
	return name
		.replace(/\.mdx?$/i, '')
		.replace(/[-_]+/g, ' ')
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.trim();
}

function walkFiles(dir, baseDir = dir) {
	if (!fs.existsSync(dir)) return [];
	const results = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (IGNORED_DIRS.has(entry.name)) continue;
		const fullPath = path.join(dir, entry.name);
		const relPath = toPosix(path.relative(baseDir, fullPath));
		if (entry.isDirectory()) {
			results.push(...walkFiles(fullPath, baseDir));
		} else if (entry.isFile()) {
			results.push({ fullPath, relPath });
		}
	}
	return results;
}

function toStarlightSlug(targetRelPath) {
	const withoutExt = targetRelPath.replace(/\.mdx?$/i, '');
	const lower = withoutExt.toLowerCase();
	if (lower === 'index') return '';
	if (lower.endsWith('/index')) return lower.slice(0, -'/index'.length);
	return lower;
}

function slugToUrl(base, slug) {
	if (!slug) return base;
	return `${base}${slug}/`;
}

function extractLeadingOrder(filename) {
	const match = path.basename(filename).match(/^(\d+)[-_.\s]/);
	return match ? Number.parseInt(match[1], 10) : null;
}

function parseFrontmatter(content) {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) {
		return { hasFrontmatter: false, frontmatter: '', body: content };
	}
	return {
		hasFrontmatter: true,
		frontmatter: match[1],
		body: content.slice(match[0].length),
	};
}

function extractAndStripFirstH1(body) {
	const lines = body.split(/\r?\n/);
	let inFence = false;
	let fenceChar = '';
	let h1Index = -1;
	let h1Title = '';

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const char = fenceMatch[1][0];
			if (!inFence) {
				inFence = true;
				fenceChar = char;
			} else if (char === fenceChar) {
				inFence = false;
				fenceChar = '';
			}
			continue;
		}
		if (inFence) continue;

		const h1Match = line.match(/^#\s+(.+?)\s*#*\s*$/);
		if (h1Match) {
			h1Index = i;
			h1Title = stripInlineMarkdown(h1Match[1]);
			break;
		}
	}

	if (h1Index === -1) {
		return { title: null, body };
	}

	const nextLines = [...lines];
	nextLines.splice(h1Index, 1);
	if (nextLines[h1Index] !== undefined && nextLines[h1Index].trim() === '') {
		nextLines.splice(h1Index, 1);
	}
	return { title: h1Title, body: nextLines.join('\n') };
}

function extractDescriptionFromBody(body) {
	const lines = body.split(/\r?\n/);
	let inFence = false;
	for (const line of lines) {
		if (/^\s*(`{3,}|~{3,})/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed.startsWith('|')) continue;
		const cleaned = stripInlineMarkdown(trimmed.replace(/^>\s*/, ''));
		if (cleaned.length >= 8) {
			return cleaned.slice(0, 160);
		}
	}
	return '';
}

function rewriteMarkdownLinks(body, sourceRelPath, sourceToUrl) {
	const sourceDir = path.posix.dirname(sourceRelPath);
	const lines = body.split(/\r?\n/);
	let inFence = false;
	let fenceChar = '';

	const rewritten = lines.map((line) => {
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const char = fenceMatch[1][0];
			if (!inFence) {
				inFence = true;
				fenceChar = char;
			} else if (char === fenceChar) {
				inFence = false;
				fenceChar = '';
			}
			return line;
		}
		if (inFence) return line;

		return line.replace(/(?<!!)\[([^\]]+)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (full, label, rawHref, titlePart = '') => {
			if (
				rawHref.startsWith('#') ||
				rawHref.startsWith('/') ||
				/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawHref)
			) {
				return full;
			}

			const hashIdx = rawHref.indexOf('#');
			const hrefPath = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
			const hash = hashIdx >= 0 ? rawHref.slice(hashIdx) : '';

			if (!hrefPath) return full;

			const resolved = path.posix.normalize(
				sourceDir === '.' ? hrefPath : path.posix.join(sourceDir, hrefPath),
			);

			const candidates = [
				resolved,
				resolved.toLowerCase(),
				`${resolved}.md`,
				`${resolved}.mdx`,
				path.posix.join(resolved, 'README.md'),
				path.posix.join(resolved, 'index.md'),
			];

			for (const candidate of candidates) {
				const mapped = sourceToUrl.get(candidate);
				if (mapped) {
					return `[${label}](${mapped}${hash}${titlePart})`;
				}
			}

			return full;
		});
	});

	return rewritten.join('\n');
}

function buildAutoSidebar(docEntries, hasIndex) {
	const sidebar = [];

	if (hasIndex) {
		sidebar.push({
			label: '概览',
			items: [{ label: '项目总览', link: '/' }],
		});
	}

	const rootDocs = [];
	const subDirs = new Set();

	for (const entry of docEntries) {
		if (entry.slug === '') continue;
		const slashIdx = entry.targetRelPath.indexOf('/');
		if (slashIdx === -1) {
			rootDocs.push(entry);
		} else {
			subDirs.add(entry.targetRelPath.slice(0, slashIdx));
		}
	}

	if (rootDocs.length > 0) {
		rootDocs.sort((a, b) => {
			const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
			const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
			if (orderA !== orderB) return orderA - orderB;
			return a.targetRelPath.localeCompare(b.targetRelPath, 'en', { numeric: true });
		});

		sidebar.push({
			label: '设计文档',
			items: rootDocs.map((doc) => ({
				label: doc.title,
				slug: doc.slug,
			})),
		});
	}

	for (const dirName of [...subDirs].sort()) {
		sidebar.push({
			label: prettifyName(dirName),
			items: [{ autogenerate: { directory: dirName } }],
		});
	}

	return sidebar;
}

export function prepareSubsite({
	engineRoot,
	sourceDir,
	workDir,
	site: cliSite,
	base: cliBase,
	repoUrl: cliRepoUrl,
}) {
	const absSource = path.resolve(sourceDir);
	if (!fs.existsSync(absSource)) {
		throw new Error(`Source directory does not exist: ${absSource}`);
	}

	const configPath = path.join(absSource, 'docs.json');
	const userConfig = fs.existsSync(configPath)
		? JSON.parse(fs.readFileSync(configPath, 'utf8'))
		: {};

	const repoName = path.basename(absSource);
	const site = cliSite || userConfig.site || 'https://airdb.wiki/';
	const base = normalizeBase(cliBase || userConfig.base || `/${repoName}/`);
	const docsDirName = userConfig.docsDir ?? 'docs';
	const absDocsDir = docsDirName ? path.join(absSource, docsDirName) : absSource;
	const hasDocsDir = Boolean(docsDirName) && fs.existsSync(absDocsDir) && fs.statSync(absDocsDir).isDirectory();

	// Clean and recreate isolated workspace inside .subsite-build
	fs.rmSync(workDir, { recursive: true, force: true });
	const contentDocsDir = path.join(workDir, 'src', 'content', 'docs');
	const publicOutDir = path.join(workDir, 'public');
	fs.mkdirSync(contentDocsDir, { recursive: true });
	fs.mkdirSync(publicOutDir, { recursive: true });

	// Write Starlight content collection config (Astro Content Layer API)
	fs.writeFileSync(
		path.join(workDir, 'src', 'content.config.ts'),
		[
			"import { defineCollection } from 'astro:content';",
			"import { docsLoader } from '@astrojs/starlight/loaders';",
			"import { docsSchema } from '@astrojs/starlight/schema';",
			'',
			'export const collections = {',
			'\tdocs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),',
			'};',
			'',
		].join('\n'),
		'utf8',
	);

	// Copy shared public assets (favicon/og) from engine, then overlay subsite public/
	const enginePublicDir = path.join(engineRoot, 'public');
	for (const asset of ['favicon.ico', 'favicon.png', 'favicon.svg', 'og.jpg']) {
		const srcAsset = path.join(enginePublicDir, asset);
		if (fs.existsSync(srcAsset)) {
			fs.copyFileSync(srcAsset, path.join(publicOutDir, asset));
		}
	}
	const subsitePublicDir = path.join(absSource, 'public');
	if (fs.existsSync(subsitePublicDir) && fs.statSync(subsitePublicDir).isDirectory()) {
		fs.cpSync(subsitePublicDir, publicOutDir, { recursive: true });
	}

	// Discover markdown docs and adjacent static assets
	const plannedDocs = [];
	const plannedAssets = [];

	const docsFiles = hasDocsDir
		? walkFiles(absDocsDir, absDocsDir)
		: walkFiles(absSource, absSource);

	for (const file of docsFiles) {
		const ext = path.extname(file.relPath).toLowerCase();
		const sourceRelPath = hasDocsDir ? toPosix(path.join(docsDirName, file.relPath)) : file.relPath;
		if (MARKDOWN_EXTS.has(ext)) {
			const targetRelPath =
				!hasDocsDir && /^readme\.mdx?$/i.test(file.relPath)
					? `index${ext}`
					: file.relPath;
			plannedDocs.push({
				fullPath: file.fullPath,
				sourceRelPath,
				targetRelPath,
			});
		} else if (hasDocsDir) {
			plannedAssets.push({
				fullPath: file.fullPath,
				targetRelPath: file.relPath,
			});
		}
	}

	// Map root README.md -> index.md when docs/ does not already define index.md(x)
	const hasExplicitIndex = plannedDocs.some((d) => /^index\.mdx?$/i.test(d.targetRelPath));
	const rootReadmePath = path.join(absSource, 'README.md');
	if (hasDocsDir && !hasExplicitIndex && fs.existsSync(rootReadmePath)) {
		plannedDocs.unshift({
			fullPath: rootReadmePath,
			sourceRelPath: 'README.md',
			targetRelPath: 'index.md',
		});
	}

	// Build source-relative-path -> Starlight URL lookup table for link rewriting
	const sourceToUrl = new Map();
	for (const doc of plannedDocs) {
		const slug = toStarlightSlug(doc.targetRelPath);
		const url = slugToUrl(base, slug);
		sourceToUrl.set(doc.sourceRelPath, url);
		sourceToUrl.set(doc.sourceRelPath.toLowerCase(), url);
	}

	// Copy non-markdown assets inside docs/
	for (const asset of plannedAssets) {
		const dest = path.join(contentDocsDir, asset.targetRelPath);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		fs.copyFileSync(asset.fullPath, dest);
	}

	// Transform and write markdown files
	let inferredSiteTitle = '';
	let inferredDescription = '';
	const processedEntries = [];

	for (const doc of plannedDocs) {
		const raw = fs.readFileSync(doc.fullPath, 'utf8');
		const { hasFrontmatter, frontmatter, body: rawBody } = parseFrontmatter(raw);
		const slug = toStarlightSlug(doc.targetRelPath);
		const order = extractLeadingOrder(doc.targetRelPath);

		const titleInFmMatch = hasFrontmatter ? frontmatter.match(/^title\s*:\s*(.+)$/m) : null;
		let title = titleInFmMatch ? titleInFmMatch[1].trim().replace(/^['"]|['"]$/g, '') : null;
		let body = rawBody;

		if (!title) {
			const h1Result = extractAndStripFirstH1(body);
			title = h1Result.title || (slug === '' ? prettifyName(repoName) : prettifyName(path.basename(doc.targetRelPath)));
			body = h1Result.body;
		}

		if (slug === '') {
			inferredSiteTitle = title;
			inferredDescription = extractDescriptionFromBody(body);
		}

		body = rewriteMarkdownLinks(body, doc.sourceRelPath, sourceToUrl);

		let finalFrontmatter = frontmatter.trim();
		if (!titleInFmMatch) {
			const titleLine = `title: ${JSON.stringify(title)}`;
			finalFrontmatter = finalFrontmatter ? `${titleLine}\n${finalFrontmatter}` : titleLine;
		}
		if (order !== null && !/^sidebar\s*:/m.test(finalFrontmatter)) {
			finalFrontmatter += `\nsidebar:\n  order: ${order}`;
		}

		const finalContent = `---\n${finalFrontmatter}\n---\n\n${body.trimStart()}`;
		const dest = path.join(contentDocsDir, doc.targetRelPath);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		fs.writeFileSync(dest, finalContent, 'utf8');

		processedEntries.push({
			title,
			slug,
			order,
			targetRelPath: doc.targetRelPath,
		});
	}

	const hasIndex = processedEntries.some((e) => e.slug === '');
	const title = userConfig.title || `${inferredSiteTitle || prettifyName(repoName)} Docs`;
	const description = userConfig.description || inferredDescription || `${title} documentation`;
	const githubUrl = userConfig.github || cliRepoUrl || '';
	const social = Array.isArray(userConfig.social)
		? userConfig.social
		: githubUrl
			? [{ label: 'GitHub', icon: 'github', href: githubUrl }]
			: [];

	const locales = userConfig.locales || {
		root: {
			label: userConfig.localeLabel || '简体中文',
			lang: userConfig.lang || 'zh-CN',
		},
	};

	const sidebar = Array.isArray(userConfig.sidebar)
		? userConfig.sidebar
		: buildAutoSidebar(processedEntries, hasIndex);

	const resolvedConfig = {
		site,
		base,
		title,
		description,
		favicon: userConfig.favicon || '/favicon.png',
		locales,
		social,
		sidebar,
		mermaid: userConfig.mermaid !== false,
	};

	fs.writeFileSync(
		path.join(workDir, 'subsite.resolved.json'),
		JSON.stringify(resolvedConfig, null, 2) + '\n',
		'utf8',
	);

	return {
		resolvedConfig,
		docCount: processedEntries.length,
		assetCount: plannedAssets.length,
	};
}
