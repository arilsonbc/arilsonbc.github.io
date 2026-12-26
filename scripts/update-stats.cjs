const fs = require('fs');
const path = require('path');

const user = process.env.GITHUB_USER || 'arilsonbc';
const token = process.env.GITHUB_TOKEN || '';

const trackedRepos = [
  'token-widget',
  'LocalTransfer',
  'fire-emblem-8-port',
  'observatorio-serafina-correa',
  'screenink',
  'HeavyShot',
  'AudioLivre',
  'cofre-expert',
  'adesivos-moto',
  'MacroL2',
  'thumbnail-download'
];

const headers = {
  'User-Agent': 'arilsonbc-portfolio-sync',
  Accept: 'application/vnd.github+json'
};
if (token) headers.Authorization = `Bearer ${token}`;

async function fetchJson(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

(async () => {
  try {
    const [profile, allRepos] = await Promise.all([
      fetchJson(`https://api.github.com/users/${user}`),
      fetchJson(`https://api.github.com/users/${user}/repos?per_page=100&sort=updated`)
    ]);

    const originalRepos = allRepos.filter((r) => !r.fork).length;
    const forkRepos = allRepos.filter((r) => r.fork).length;
    const repoMap = new Map(allRepos.map((r) => [r.name, r]));

    const reposOut = {};
    for (const name of trackedRepos) {
      const repo = repoMap.get(name);
      if (!repo) continue;
      let releaseTag = null;
      try {
        const rel = await fetchJson(`https://api.github.com/repos/${user}/${name}/releases/latest`);
        if (rel && rel.tag_name) releaseTag = rel.tag_name;
      } catch {
        // Sem release publicada ainda
      }
      const stars =
        name === 'cofre-expert'
          ? ['cofre-facil', 'cofre-medio', 'cofre-dificil', 'cofre-expert'].reduce(
              (sum, k) => sum + (repoMap.get(k)?.stargazers_count || 0),
              0
            )
          : repo.stargazers_count || 0;
      reposOut[name] = {
        stars,
        updated: (repo.pushed_at || '').slice(0, 10),
        releaseTag
      };
    }

    const payload = {
      generatedAt: new Date().toISOString(),
      profile: {
        publicRepos: profile.public_repos,
        originalRepos,
        forkRepos
      },
      repos: reposOut
    };

    const target = path.resolve(process.cwd(), 'stats-cache.json');
    fs.writeFileSync(target, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    console.log(`Updated ${target} (${Object.keys(reposOut).length} tracked repos)`);
  } catch (err) {
    console.warn(`Sync skipped, keeping existing stats-cache.json: ${err.message}`);
  }
})();
