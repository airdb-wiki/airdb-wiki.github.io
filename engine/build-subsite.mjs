import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSubsite } from './prepare-subsite.mjs';

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
	const args = {
		source: '',
		base: '',
		site: '',
		out: '',
		repo: '',
		mode: 'build',
		port: '',
	};

	for (let i = 0; i < argv.length; i++) {
		const token = argv[i];
		if (token === '--') continue;
		if (token === '--source' && argv[i + 1]) {
			args.source = argv[++i];
		} else if (token === '--base' && argv[i + 1]) {
			args.base = argv[++i];
		} else if (token === '--site' && argv[i + 1]) {
			args.site = argv[++i];
		} else if (token === '--out' && argv[i + 1]) {
			args.out = argv[++i];
		} else if (token === '--repo' && argv[i + 1]) {
			args.repo = argv[++i];
		} else if (token === '--port' && argv[i + 1]) {
			args.port = argv[++i];
		} else if (token === '--dev') {
			args.mode = 'dev';
		} else if (token === '--preview') {
			args.mode = 'preview';
		} else if (token === '--help' || token === '-h') {
			printUsage();
			process.exit(0);
		}
	}

	return args;
}

function printUsage() {
	console.log(`Usage:
  node engine/build-subsite.mjs --source <path-to-docs-repo> [options]

Options:
  --source <dir>   Path to the pure-Markdown repository (required)
  --base <path>    URL base path, e.g. /ferry/ (defaults to docs.json or /<repo-name>/)
  --site <url>     Site origin URL (default: https://airdb.wiki/)
  --out <dir>      Output directory (default: .subsite-build/dist)
  --repo <url>     GitHub repository URL for header icon
  --dev            Run astro dev server for local live preview
  --preview        Run astro preview server for built output
  --port <num>     Port for --dev or --preview
`);
}

const args = parseArgs(process.argv.slice(2));
if (!args.source) {
	console.error('Error: --source <dir> is required.\n');
	printUsage();
	process.exit(1);
}

const workDir = path.join(engineRoot, '.subsite-build');
const outDir = args.out ? path.resolve(args.out) : path.join(workDir, 'dist');

const { resolvedConfig, docCount, assetCount } = prepareSubsite({
	engineRoot,
	sourceDir: args.source,
	workDir,
	site: args.site || undefined,
	base: args.base || undefined,
	repoUrl: args.repo || undefined,
});

console.log(
	`[airdb-docs-engine] Prepared "${resolvedConfig.title}" (${docCount} docs, ${assetCount} assets) -> base=${resolvedConfig.base}`,
);

const astroBin = path.join(engineRoot, 'node_modules', '.bin', 'astro');
const astroArgs = [args.mode, '--config', 'engine/astro.subsite.config.mjs'];
if (args.port && (args.mode === 'dev' || args.mode === 'preview')) {
	astroArgs.push('--port', args.port);
}

const result = spawnSync(astroBin, astroArgs, {
	cwd: engineRoot,
	stdio: 'inherit',
	env: {
		...process.env,
		SUBSITE_WORK_DIR: workDir,
		SUBSITE_OUT_DIR: outDir,
	},
});

if (result.error) {
	console.error(result.error);
	process.exit(1);
}
process.exit(result.status ?? 0);
