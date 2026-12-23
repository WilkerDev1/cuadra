import { REPO } from './site';

export interface Download {
  system: string;
  file: string;
  url: string;
  megabytes: number;
}

export interface Release {
  version: string;
  url: string;
  downloads: Download[];
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
  assets: { name: string; browser_download_url: string; size: number; state: string }[];
}

const SYSTEMS: readonly [RegExp, string][] = [
  [/\.apk$/i, 'Android'],
  [/\.(msi|exe)$/i, 'Windows'],
  [/\.dmg$/i, 'macOS'],
  [/\.(appimage|deb|rpm)$/i, 'Linux'],
];

/**
 * Instaladores de la última versión publicada en GitHub. Solo se consulta al compilar para publicar
 * (CUADRA_RELEASES=1, ver .github/workflows/pages.yml). Si no hay ninguno, o GitHub no responde, la página no
 * enseña enlaces: nunca uno roto.
 */
export async function latestRelease(): Promise<Release | null> {
  if (process.env['CUADRA_RELEASES'] !== '1') return null;
  const api = REPO.replace('https://github.com/', 'https://api.github.com/repos/') + '/releases/latest';
  const token = process.env['GITHUB_TOKEN'];
  try {
    const response = await fetch(api, {
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return null; // todavía no hay ninguna versión publicada
    if (!response.ok) throw new Error(`GitHub respondió ${response.status}`);
    return toRelease((await response.json()) as GitHubRelease);
  } catch (error) {
    console.warn('[sitio] sin datos de versiones; la página de descarga sale sin instaladores:', error);
    return null;
  }
}

export function toRelease(release: GitHubRelease): Release | null {
  const downloads = release.assets.flatMap((asset): Download[] => {
    const system = SYSTEMS.find(([pattern]) => pattern.test(asset.name))?.[1];
    if (system === undefined || asset.state !== 'uploaded') return [];
    return [{ system, file: asset.name, url: asset.browser_download_url, megabytes: asset.size / 1_000_000 }];
  });
  return downloads.length === 0 ? null : { version: release.tag_name, url: release.html_url, downloads };
}
