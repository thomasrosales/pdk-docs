const BASE = '';

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

export const api = {
  listPdks: () => get('/pdks'),
  listVersions: (pdkName) => get(`/pdks/${pdkName}/versions`),
  getNav: (pdkName, versionTag) => get(`/pdks/${pdkName}/versions/${versionTag}/nav`),
  getPageByPath: (pdkName, versionTag, path) =>
    get(`/pdks/${pdkName}/versions/${versionTag}/pages/by-path?path=${encodeURIComponent(path)}`),
};
