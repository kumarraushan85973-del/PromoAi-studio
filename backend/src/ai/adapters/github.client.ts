/**
 * GitHub repository analysis via the public REST API (Phase 2).
 *
 * No token is required to read public repositories, but GitHub rate-limits anonymous
 * requests to 60/hour. A token (GITHUB_TOKEN) is picked up when present; whether one is
 * configured is always reported, never assumed.
 *
 * Everything returned here is fact fetched from GitHub. Nothing is inferred.
 */

import type { GitHubRepoFacts } from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { fetchWithTimeout } from './helpers.js';
import { truncate } from '../extract/text.js';

const API_ROOT = 'https://api.github.com';
const MAX_KEY_FILES = 12;
const MAX_KEY_FILE_CHARS = 8000;

/** Files always worth reading when present. */
const PREFERRED_FILES = [
  'README.md',
  'README.rst',
  'README.txt',
  'readme.md',
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
  'composer.json',
];

/** Paths whose presence signals a framework or architecture, checked against the tree. */
const FRAMEWORK_SIGNATURES: Array<{ file: RegExp; label: string }> = [
  { file: /^next\.config\.(js|mjs|ts)$/, label: 'Next.js' },
  { file: /^nuxt\.config\.(js|ts)$/, label: 'Nuxt' },
  { file: /^angular\.json$/, label: 'Angular' },
  { file: /^svelte\.config\.(js|ts)$/, label: 'SvelteKit' },
  { file: /^vite\.config\.(js|ts|mjs)$/, label: 'Vite' },
  { file: /^manage\.py$/, label: 'Django' },
  { file: /^settings\.py$/, label: 'Django' },
  { file: /^main\.py$/, label: 'Python entrypoint' },
  { file: /^Dockerfile$/, label: 'Docker' },
  { file: /^docker-compose\.ya?ml$/, label: 'Docker Compose' },
  { file: /^compose\.ya?ml$/, label: 'Docker Compose' },
  { file: /\.tf$/, label: 'Terraform' },
  { file: /^prisma\/schema\.prisma$/, label: 'Prisma' },
];

interface GitHubError {
  message?: string;
  documentation_url?: string;
}

export interface GitHubAnalysisOptions {
  maxFiles?: number;
  signal?: AbortSignal;
}

export class GitHubClient {
  readonly provider = 'github-rest';

  private get token(): string | undefined {
    const value = process.env.GITHUB_TOKEN?.trim();
    return value && value.length > 0 ? value : undefined;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PromoAI-Studio',
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  /** Whether a token is configured. Reported by /system/capabilities. */
  tokenConfigured(): boolean {
    return this.token !== undefined;
  }

  private async getJson<T>(url: string, timeoutMs = 15_000): Promise<{ ok: true; data: T } | { ok: false; error: string; status?: number }> {
    const result = await fetchWithTimeout(url, { headers: this.headers(), timeoutMs });
    if (!result.ok) return { ok: false, error: result.error };

    if (result.response.status === 404) {
      return { ok: false, status: 404, error: 'Repository not found, or it is private.' };
    }
    if (result.response.status === 403 || result.response.status === 429) {
      const reset = result.response.headers.get('x-ratelimit-reset');
      const body = (await result.response.json().catch(() => ({}))) as GitHubError;
      const when = reset ? new Date(Number(reset) * 1000).toLocaleTimeString() : 'shortly';
      return {
        ok: false,
        status: result.response.status,
        error: `GitHub API rate limit reached${body.message ? ` (${body.message})` : ''}. Resets ${when}. Set GITHUB_TOKEN to raise the limit to 5000/hour.`,
      };
    }
    if (!result.response.ok) {
      const body = (await result.response.json().catch(() => ({}))) as GitHubError;
      return {
        ok: false,
        status: result.response.status,
        error: `GitHub responded HTTP ${result.response.status}${body.message ? `: ${body.message}` : ''}`,
      };
    }

    try {
      return { ok: true, data: (await result.response.json()) as T };
    } catch {
      return { ok: false, error: 'GitHub returned a non-JSON response' };
    }
  }

  /** Fetch metadata, languages, README, tree, manifests and key files. */
  async fetchFacts(
    owner: string,
    repo: string,
    options: GitHubAnalysisOptions = {},
  ): Promise<GitHubRepoFacts> {
    const warnings: string[] = [];
    const maxFiles = Math.min(options.maxFiles ?? MAX_KEY_FILES, 25);

    const repoResult = await this.getJson<{
      full_name: string;
      name: string;
      owner: { login: string };
      description: string | null;
      default_branch: string;
      stargazers_count: number;
      forks_count: number;
      open_issues_count: number;
      license: { spdx_id?: string; name?: string } | null;
      topics?: string[];
      html_url: string;
      created_at: string;
      pushed_at: string | null;
    }>(`${API_ROOT}/repos/${owner}/${repo}`);

    if (!repoResult.ok) throw new Error(repoResult.error);
    const meta = repoResult.data;
    const branch = meta.default_branch || 'main';

    const [languagesResult, readmeResult, treeResult] = await Promise.all([
      this.getJson<Record<string, number>>(`${API_ROOT}/repos/${owner}/${repo}/languages`),
      this.getJson<{ content?: string; encoding?: string; path: string }>(
        `${API_ROOT}/repos/${owner}/${repo}/readme`,
      ),
      this.getJson<{ tree: Array<{ path: string; type: string; size?: number }>; truncated?: boolean }>(
        `${API_ROOT}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      ),
    ]);

    if (!languagesResult.ok) warnings.push(`Language breakdown unavailable: ${languagesResult.error}`);

    let readme: string | null = null;
    if (!readmeResult.ok) {
      if (readmeResult.status !== 404) warnings.push(`README unavailable: ${readmeResult.error}`);
    } else {
      readme = decodeBase64(readmeResult.data.content);
      if (readme === null) warnings.push('README could not be decoded.');
    }

    let tree: GitHubRepoFacts['tree'] = [];
    if (!treeResult.ok) {
      warnings.push(`Repository tree unavailable: ${treeResult.error}`);
    } else {
      if (treeResult.data.truncated) {
        warnings.push('GitHub truncated the repository tree (very large repository); file analysis is partial.');
      }
      tree = treeResult.data.tree
        .filter((entry) => entry.type === 'blob' || entry.type === 'tree')
        .map((entry) => ({
          path: entry.path,
          type: entry.type === 'tree' ? ('dir' as const) : ('file' as const),
          ...(entry.size !== undefined ? { size: entry.size } : {}),
        }));
    }

    const dependencies: GitHubRepoFacts['dependencies'] = [];
    const frameworks = detectFrameworks(tree.map((entry) => entry.path));
    const keyFiles: GitHubRepoFacts['keyFiles'] = [];

    // Manifests first: they define the tech stack, so they get priority for the last slot.
    for (const manifestPath of pickManifests(tree.map((entry) => entry.path))) {
      const fetched = await this.fetchFile(owner, repo, branch, manifestPath);
      if (!fetched) {
        warnings.push(`Could not read ${manifestPath}.`);
        continue;
      }
      dependencies.push(...parseManifest(manifestPath, fetched.content));
      if (keyFiles.length < maxFiles) {
        keyFiles.push({ path: manifestPath, content: fetched.content, truncated: fetched.truncated });
      }
    }

    // Then the small set of documentation/config files that explain the product.
    for (const candidate of pickKeyFiles(tree.map((entry) => entry.path))) {
      if (keyFiles.length >= maxFiles) break;
      if (keyFiles.some((file) => file.path === candidate)) continue;
      const fetched = await this.fetchFile(owner, repo, branch, candidate);
      if (!fetched) continue;
      keyFiles.push({ path: candidate, content: fetched.content, truncated: fetched.truncated });
    }

    if (readme) {
      const capped = truncate(readme, MAX_KEY_FILE_CHARS);
      keyFiles.unshift({ path: 'README', content: capped.text, truncated: capped.truncated });
    }

    return {
      metadata: {
        owner: meta.owner.login,
        name: meta.name,
        fullName: meta.full_name,
        description: meta.description,
        defaultBranch: branch,
        stars: meta.stargazers_count,
        forks: meta.forks_count,
        openIssues: meta.open_issues_count,
        license: meta.license?.spdx_id ?? meta.license?.name ?? null,
        topics: meta.topics ?? [],
        htmlUrl: meta.html_url,
        createdAt: meta.created_at,
        pushedAt: meta.pushed_at,
      },
      languages: languagesResult.ok ? languagesResult.data : {},
      readme,
      tree,
      dependencies: dedupeDependencies(dependencies),
      frameworks,
      keyFiles,
      warnings,
    };
  }

  private async fetchFile(
    owner: string,
    repo: string,
    branch: string,
    path: string,
  ): Promise<{ content: string; truncated: boolean } | null> {
    // Raw host avoids burning rate-limited API quota for file contents.
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const result = await fetchWithTimeout(
      `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${encodedPath}`,
      { headers: { 'User-Agent': 'PromoAI-Studio' }, timeoutMs: 15_000 },
    );
    if (!result.ok || !result.response.ok) return null;
    const text = await result.response.text().catch(() => null);
    if (text === null) return null;
    const capped = truncate(text, MAX_KEY_FILE_CHARS);
    return { content: capped.text, truncated: capped.truncated };
  }
}

let singleton: GitHubClient | null = null;

export function getGitHubClient(): GitHubClient {
  singleton ??= new GitHubClient();
  return singleton;
}

/** Whether a GitHub token is configured, for capability reporting. */
export function githubTokenConfigured(): boolean {
  return getGitHubClient().tokenConfigured();
}

/** The one public fact every GitHub capability report needs. */
export function githubEnvHint(): string {
  const env = getEnv();
  return githubTokenConfigured()
    ? 'GITHUB_TOKEN is set (5000 requests/hour)'
    : `No GITHUB_TOKEN set: anonymous limit is 60 requests/hour. AI_EXECUTION_MODE=${env.AI_EXECUTION_MODE}.`;
}

function decodeBase64(content: string | undefined): string | null {
  if (!content) return null;
  try {
    return Buffer.from(content.replace(/\s/g, ''), 'base64').toString('utf8');
  } catch {
    return null;
  }
}

export function detectFrameworks(paths: string[]): string[] {
  const found = new Set<string>();
  const basenames = paths.map((path) => path.split('/').pop() ?? path);
  for (const signature of FRAMEWORK_SIGNATURES) {
    if (basenames.some((name) => signature.file.test(name))) found.add(signature.label);
  }
  const joined = paths.join('\n');
  if (/(^|\/)next\.config\./.test(joined)) found.add('Next.js');
  return [...found].sort();
}

/** Choose manifest files worth reading, shallowest first. */
export function pickManifests(paths: string[]): string[] {
  const manifestNames = /^(package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|pom\.xml|build\.gradle|composer\.json)$/;
  return paths
    .filter((path) => manifestNames.test(path.split('/').pop() ?? ''))
    .filter((path) => path.split('/').length <= 3)
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, 4);
}

/** Choose documentation and config files, preferring shallow, well-known names. */
export function pickKeyFiles(paths: string[]): string[] {
  const scored = paths
    .filter((path) => !path.endsWith('/'))
    .map((path) => {
      const lower = path.toLowerCase();
      const base = lower.split('/').pop() ?? lower;
      let score = 0;
      if (PREFERRED_FILES.includes(base)) score += 100;
      if (base.startsWith('readme')) score += 80;
      if (/^(docs?|documentation)\//.test(lower)) score += 40;
      if (base.endsWith('.md') || base.endsWith('.mdx')) score += 20;
      if (/(architecture|design|overview|features|spec|api|guide)/.test(base)) score += 25;
      if (/^(src|app|lib|packages)\//.test(lower)) score += 10;
      score -= path.split('/').length * 2;
      return { path, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.path);

  const seenDocs = new Set<string>();
  const result: string[] = [];
  for (const path of scored) {
    const isDoc = /\.(md|mdx|rst|txt)$/i.test(path);
    if (isDoc) {
      // Cap documentation at 6 files so code/config still gets a slot.
      if (seenDocs.size >= 6) continue;
      seenDocs.add(path);
    }
    result.push(path);
  }
  return result.slice(0, 10);
}

/** Parse a manifest into a flat dependency list. Unparseable manifests yield nothing. */
export function parseManifest(
  path: string,
  content: string,
): Array<{ ecosystem: string; name: string; version: string; dev: boolean }> {
  const base = path.split('/').pop() ?? path;
  const out: Array<{ ecosystem: string; name: string; version: string; dev: boolean }> = [];

  try {
    if (base === 'package.json') {
      const parsed = JSON.parse(content) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      for (const [name, version] of Object.entries(parsed.dependencies ?? {})) {
        out.push({ ecosystem: 'npm', name, version, dev: false });
      }
      for (const [name, version] of Object.entries(parsed.devDependencies ?? {})) {
        out.push({ ecosystem: 'npm', name, version, dev: true });
      }
      return out;
    }

    if (base === 'requirements.txt') {
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = /^([A-Za-z0-9_.\-[\]]+)\s*([=<>!~]=?.*)?$/.exec(trimmed);
        const name = match?.[1];
        if (name) out.push({ ecosystem: 'pip', name, version: match?.[2] ?? '', dev: false });
      }
      return out;
    }

    if (base === 'pyproject.toml') {
      const deps = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(content);
      if (deps?.[1]) {
        for (const raw of deps[1].split('\n')) {
          const match = /"([A-Za-z0-9_.\-]+)\s*([^"]*)"/.exec(raw);
          const name = match?.[1];
          if (name) out.push({ ecosystem: 'pip', name, version: (match?.[2] ?? '').trim(), dev: false });
        }
      }
      return out;
    }

    if (base === 'Cargo.toml') {
      const deps = /\[dependencies\]([\s\S]*?)(\n\[|$)/.exec(content);
      if (deps?.[1]) {
        for (const line of deps[1].split('\n')) {
          const match = /^([A-Za-z0-9_\-]+)\s*=\s*(.+)$/.exec(line.trim());
          const name = match?.[1];
          if (name) out.push({ ecosystem: 'cargo', name, version: match?.[2] ?? '', dev: false });
        }
      }
      return out;
    }

    if (base === 'go.mod') {
      for (const line of content.split('\n')) {
        const match = /^\s*([\w.\-/]+)\s+v([\d.]+)/.exec(line);
        const name = match?.[1];
        if (name) out.push({ ecosystem: 'go', name, version: `v${match?.[2] ?? ''}`, dev: false });
      }
      return out;
    }

    if (base === 'composer.json') {
      const parsed = JSON.parse(content) as {
        require?: Record<string, string>;
        'require-dev'?: Record<string, string>;
      };
      for (const [name, version] of Object.entries(parsed.require ?? {})) {
        out.push({ ecosystem: 'composer', name, version, dev: false });
      }
      for (const [name, version] of Object.entries(parsed['require-dev'] ?? {})) {
        out.push({ ecosystem: 'composer', name, version, dev: true });
      }
      return out;
    }
  } catch {
    // A manifest we cannot parse simply contributes no dependencies.
    return [];
  }
  return out;
}

function dedupeDependencies<T extends { ecosystem: string; name: string }>(deps: T[]): T[] {
  const seen = new Set<string>();
  return deps.filter((dep) => {
    const key = `${dep.ecosystem}:${dep.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
