import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLinksValidator from 'starlight-links-validator';
import markdocGrammar from '../grammars/markdoc.tmLanguage.json';
import remarkMermaid from './remark-mermaid.mjs';

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = path.resolve(engineRoot, process.env.SUBSITE_WORK_DIR || '.subsite-build');
const outDir = path.resolve(engineRoot, process.env.SUBSITE_OUT_DIR || path.join(workDir, 'dist'));
const resolvedConfigPath = path.join(workDir, 'subsite.resolved.json');

if (!fs.existsSync(resolvedConfigPath)) {
	throw new Error(
		`Missing ${resolvedConfigPath}. Run "node engine/build-subsite.mjs --source <dir>" instead of invoking astro directly.`,
	);
}

const subsite = JSON.parse(fs.readFileSync(resolvedConfigPath, 'utf8'));

const customCss = [];
if (!process.env.NO_GRADIENTS) {
	customCss.push('./src/assets/landing.css');
}
if (subsite.mermaid !== false) {
	customCss.push('./engine/mermaid.css');
}

export default defineConfig({
	site: subsite.site,
	base: subsite.base,
	trailingSlash: 'always',
	srcDir: path.join(workDir, 'src'),
	publicDir: path.join(workDir, 'public'),
	outDir,
	cacheDir: path.join(workDir, '.astro'),
	markdown: {
		remarkPlugins: subsite.mermaid !== false ? [remarkMermaid] : [],
	},
	integrations: [
		starlight({
			title: subsite.title,
			description: subsite.description,
			favicon: subsite.favicon,
			social: subsite.social,
			customCss,
			locales: subsite.locales,
			sidebar: subsite.sidebar,
			components:
				subsite.mermaid !== false
					? {
							Head: './engine/SubsiteHead.astro',
						}
					: {},
			expressiveCode: {
				shiki: {
					langs: [markdocGrammar],
				},
			},
			plugins: process.env.CHECK_LINKS
				? [
						starlightLinksValidator({
							errorOnFallbackPages: false,
							errorOnInconsistentLocale: true,
						}),
					]
				: [],
		}),
	],
});
