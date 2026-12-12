// main/sentinel/supplyChain/typosquat.js
// Local Damerau-Levenshtein and confusable-character typosquatting detector

'use strict';

const TOP_NPM_PACKAGES = [
    'lodash', 'express', 'react', 'react-dom', 'axios', 'cross-env', 'colors', 'chalk',
    'commander', 'debug', 'dotenv', 'eslint', 'prettier', 'typescript', 'webpack', 'vite',
    'rollup', 'esbuild', 'babel-core', 'core-js', 'tslib', 'rxjs', 'zod', 'yup', 'joi',
    'moment', 'dayjs', 'date-fns', 'uuid', 'nanoid', 'semver', 'glob', 'minimatch',
    'rimraf', 'mkdirp', 'fs-extra', 'graceful-fs', 'chokidar', 'execa', 'shelljs',
    'yargs', 'inquirer', 'ora', 'boxen', 'ws', 'socket.io', 'node-fetch', 'got',
    'superagent', 'undici', 'cheerio', 'puppeteer', 'playwright', 'jsdom', 'mocha',
    'jest', 'vitest', 'chai', 'sinon', 'nodemon', 'pm2', 'concurrently', 'husky',
    'lint-staged', 'tailwindcss', 'postcss', 'autoprefixer', 'sass', 'less', 'styled-components',
    'mongoose', 'sequelize', 'prisma', 'typeorm', 'pg', 'mysql2', 'redis', 'sqlite3',
    'jsonwebtoken', 'bcrypt', 'argon2', 'helmet', 'cors', 'compression', 'multer',
    'cookie-parser', 'body-parser', 'passport', 'nodemailer', 'winston', 'pino', 'electron'
];

const TOP_PYPI_PACKAGES = [
    'requests', 'numpy', 'pandas', 'urllib3', 'flask', 'django', 'fastapi', 'pydantic',
    'pytest', 'scipy', 'matplotlib', 'scikit-learn', 'tensorflow', 'torch', 'torchvision',
    'pillow', 'beautifulsoup4', 'lxml', 'selenium', 'httpx', 'aiohttp', 'tornado',
    'uvicorn', 'gunicorn', 'starlette', 'sqlalchemy', 'alembic', 'psycopg2', 'pymongo',
    'redis', 'celery', 'boto3', 'botocore', 'cryptography', 'pyopenssl', 'paramiko',
    'pyjwt', 'passlib', 'bcrypt', 'pyyaml', 'toml', 'click', 'typer', 'rich', 'tqdm',
    'colorama', 'python-dotenv', 'jinja2', 'markupsafe', 'werkzeug', 'itsdangerous',
    'certifi', 'charset-normalizer', 'idna', 'six', 'packaging', 'setuptools', 'wheel',
    'pip', 'virtualenv', 'poetry', 'black', 'flake8', 'pylint', 'mypy', 'isort',
    'ruff', 'coverage', 'attrs', 'cattrs', 'marshmallow', 'pendulum', 'arrow',
    'dateutil', 'python-dateutil', 'pytz', 'regex', 'chardet', 'protobuf', 'grpcio',
    'pyparsing', 'typing-extensions', 'importlib-metadata', 'zipp', 'filelock', 'psutil'
];

const TOP_CRATES_PACKAGES = [
    'serde', 'serde_json', 'tokio', 'reqwest', 'clap', 'anyhow', 'thiserror', 'axum',
    'chrono', 'regex', 'rand', 'log', 'env_logger', 'tracing', 'tracing-subscriber',
    'futures', 'async-trait', 'hyper', 'tonic', 'tower', 'actix-web', 'rocket', 'warp',
    'sqlx', 'diesel', 'rusqlite', 'uuid', 'url', 'http', 'bytes', 'bitflags', 'once_cell',
    'lazy_static', 'parking_lot', 'crossbeam', 'rayon', 'itertools', 'nom', 'pest',
    'syn', 'quote', 'proc-macro2', 'bindgen', 'cc', 'pkg-config', 'openssl', 'rustls',
    'ring', 'sha2', 'hmac', 'base64', 'hex', 'tempfile', 'walkdir', 'glob', 'csv',
    'toml', 'serde_yaml', 'config', 'dotenvy', 'colored', 'indicatif', 'crossterm',
    'ratatui', 'nix', 'libc', 'winapi', 'windows-sys', 'mio', 'socket2', 'getrandom',
    'num-traits', 'smallvec', 'indexmap', 'dashmap', 'strum', 'derive_more', 'eyre'
];

const CATALOGUES = {
    npm: new Set(TOP_NPM_PACKAGES),
    PyPI: new Set(TOP_PYPI_PACKAGES),
    'crates.io': new Set(TOP_CRATES_PACKAGES)
};

const KNOWN_LEGITIMATE_NEIGHBOURS = new Set([
    'color', 'preact', 'nuxt', 'httpx', 'tomli', 'tomlkit', 'pyyaml', 'bcryptjs',
    'mysql', 'globby', 'ulid', 'slog', 'sha1', 'sha3', 'base32', 'serde_yaml',
    'rand_core', 'ioredis', 'eslint-plugin-react', 'ts-node', 'tsx', 'gotcha',
    'pako', 'clsx', 'flit', 'pytz', 'boto', 'toml', 'yaml', 'pymysql', 'aioredis',
    'serde_derive', 'tokio-util', 'tokio-stream', 'clap_derive', 'tracing-core',
    'http-body', 'rand_chacha', 'winnow', 'memchr', 'ahash', 'fxhash', 'blake3'
]);

function normaliseEcosystem(ecosystem) {
    const raw = String(ecosystem || '').toLowerCase();
    if (raw === 'npm') return 'npm';
    if (raw === 'pypi') return 'PyPI';
    if (raw === 'crates.io' || raw === 'cargo' || raw === 'crates') return 'crates.io';
    return '';
}

function canonicaliseSeparator(name, ecosystem) {
    if (ecosystem === 'PyPI' || ecosystem === 'crates.io') {
        return name.replace(/[-_.]+/g, '-');
    }
    return name;
}

function normaliseConfusables(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/0/g, 'o')
        .replace(/1/g, 'l')
        .replace(/rn/g, 'm')
        .replace(/vv/g, 'w')
        .replace(/[-_.]/g, '');
}

function damerauLevenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i += 1) dp[i][0] = i;
    for (let j = 0; j <= n; j += 1) dp[0][j] = j;

    for (let i = 1; i <= m; i += 1) {
        for (let j = 1; j <= n; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, dp[i - 2][j - 2] + 1);
            }
            dp[i][j] = best;
        }
    }
    return dp[m][n];
}

function checkTyposquat(packageName, ecosystem) {
    const eco = normaliseEcosystem(ecosystem);
    const catalogue = CATALOGUES[eco];
    if (!catalogue || typeof packageName !== 'string') return null;

    const lower = packageName.trim().toLowerCase();
    if (!lower) return null;

    if (eco === 'npm' && lower.startsWith('@')) {
        return null;
    }

    if (KNOWN_LEGITIMATE_NEIGHBOURS.has(lower)) {
        return null;
    }

    if (catalogue.has(lower)) {
        return null;
    }

    const canonical = canonicaliseSeparator(lower, eco);
    for (const target of catalogue) {
        if (canonical === canonicaliseSeparator(target, eco)) {
            return null;
        }
    }

    if (lower.length <= 3) {
        return null;
    }

    const stripped = lower.replace(/[-_.]/g, '');
    const confusable = normaliseConfusables(lower);

    for (const target of catalogue) {
        const targetStripped = target.replace(/[-_.]/g, '');
        if (stripped === targetStripped) {
            return { target, distance: 1, reason: 'separator-omission' };
        }
        if (confusable === normaliseConfusables(target)) {
            return { target, distance: 1, reason: 'confusable-characters' };
        }
    }

    let bestMatch = null;
    for (const target of catalogue) {
        if (Math.abs(lower.length - target.length) > 2) continue;
        const dist = damerauLevenshtein(lower, target);
        if (dist === 1 && lower.length >= 4) {
            if (!bestMatch || dist < bestMatch.distance) {
                bestMatch = { target, distance: dist, reason: 'edit-distance-1' };
            }
        } else if (dist === 2 && lower.length >= 6) {
            const sameFirst = lower[0] === target[0];
            const swappedFirst = lower[0] === target[1] && lower[1] === target[0];
            if ((sameFirst || swappedFirst) && (!bestMatch || dist < bestMatch.distance)) {
                bestMatch = { target, distance: dist, reason: 'edit-distance-2' };
            }
        }
    }

    return bestMatch;
}

function scanPackagesForTyposquats(packages, { fileName = '' } = {}) {
    const findings = [];
    const seen = new Set();
    const list = Array.isArray(packages) ? packages : [];

    for (let i = 0; i < list.length; i += 1) {
        const pkg = list[i];
        if (!pkg || !pkg.name || !pkg.ecosystem) continue;
        const key = `${pkg.ecosystem}:${pkg.name}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const hit = checkTyposquat(pkg.name, pkg.ecosystem);
        if (!hit) continue;

        findings.push({
            ruleId: 'SENTINEL-SC-010',
            name: `Potential Typosquatted Package (${pkg.name} -> ${hit.target})`,
            category: 'supply-chain',
            severity: 'High',
            stage: 'staging',
            line: pkg.line || 1,
            explanation: `Package "${pkg.name}" (${pkg.ecosystem}) closely resembles popular package "${hit.target}" (${hit.reason}, distance ${hit.distance}).`,
            snippet: `${pkg.ecosystem}: ${pkg.name}`
        });
    }

    return findings;
}

module.exports = {
    CATALOGUES,
    KNOWN_LEGITIMATE_NEIGHBOURS,
    damerauLevenshtein,
    normaliseConfusables,
    checkTyposquat,
    scanPackagesForTyposquats
};
