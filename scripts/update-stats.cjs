const fs = require('fs');
const path = require('path');

const user = process.env.GITHUB_USER || 'arilsonbc';
const token = process.env.GITHUB_TOKEN || '';

const releaseRepos = [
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
    const allRepos = [];
    for (let page = 1; ; page++) {
      const batch = await fetchJson(`https://api.github.com/users/${user}/repos?type=owner&sort=created&per_page=100&page=${page}`);
      allRepos.push(...batch.filter(r => !r.private && r.owner.login.toLowerCase() === user.toLowerCase()));
      if (batch.length < 100) break;
    }
    const repoMap = new Map(allRepos.map(r => [r.name, r]));
    if (!repoMap.size) throw new Error('Catálogo vazio');
    const forkRepos = [...repoMap.values()].filter(r => r.fork).length;
    const originalRepos = repoMap.size - forkRepos;
    const reposOut = Object.create(null);
    for (const [name, repo] of repoMap) {
      let releaseTag = null;
      if (releaseRepos.includes(name)) try {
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
        fork: repo.fork,
        homepage: repo.homepage || '',
        pages: repo.has_pages,
        description: repo.description || '',
        language: repo.language,
        topics: repo.topics || [],
        created: repo.created_at.slice(0, 10),
        stars,
        updated: (repo.pushed_at || '').slice(0, 10),
        releaseTag
      };
    }

    const payload = {
      catalogVersion: 1,
      generatedAt: new Date().toISOString(),
      profile: {
        publicRepos: repoMap.size,
        originalRepos,
        forkRepos
      },
      repos: reposOut
    };

    const target = path.resolve(process.cwd(), 'stats-cache.json');
    fs.writeFileSync(target, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    console.log(`Updated ${target} (${Object.keys(reposOut).length} tracked repos)`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
})();
