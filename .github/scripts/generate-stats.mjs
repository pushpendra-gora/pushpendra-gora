import fs from "node:fs/promises";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "pushpendra-gora";
const TOKEN = process.env.GITHUB_TOKEN || "";

const LANG_COLORS = {
  TypeScript: "#3178C6",
  JavaScript: "#F7DF1E",
  Python: "#3776AB",
  HTML: "#E34F26",
  CSS: "#38BDF8",
  Shell: "#89E051",
  SQL: "#4169E1",
  Jupyter: "#F37626",
  "Jupyter Notebook": "#F37626",
  Java: "#B07219",
  "C++": "#F34B7D",
  C: "#555555",
  "C#": "#178600",
  Kotlin: "#A97BFF",
  Dart: "#00B4AB",
  Other: "#64748B",
};

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtNum(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

async function ghFetch(url, options = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "pushpendra-gora-profile-stats",
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    ...options.headers,
  };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} on ${url}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

function computeStreaks(weeks) {
  const days = weeks
    .flatMap((w) => w.contributionDays)
    .sort((a, b) => a.date.localeCompare(b.date));

  let longest = 0;
  let running = 0;
  for (const d of days) {
    if (d.contributionCount > 0) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }

  let current = 0;
  const todayIdx = days.length - 1;
  if (todayIdx >= 0) {
    // Allow today to be 0 if user hasn't committed yet today, as long as yesterday > 0
    let idx = days[todayIdx].contributionCount > 0 ? todayIdx : todayIdx - 1;
    while (idx >= 0 && days[idx].contributionCount > 0) {
      current += 1;
      idx -= 1;
    }
  }
  return { current, longest };
}

async function fetchStats() {
  const user = await ghFetch(`https://api.github.com/users/${USERNAME}`);
  const repos = await ghFetch(
    `https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner`
  );

  const nonForkRepos = repos.filter((r) => !r.fork);
  const totalStars = nonForkRepos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
  const totalForks = nonForkRepos.reduce((s, r) => s + (r.forks_count || 0), 0);

  // Aggregate exact language bytes across owned non-fork repos
  const langBytes = {};
  for (const repo of nonForkRepos) {
    try {
      const langs = await ghFetch(repo.languages_url);
      for (const [lang, bytes] of Object.entries(langs)) {
        langBytes[lang] = (langBytes[lang] || 0) + bytes;
      }
    } catch {
      if (repo.language) {
        langBytes[repo.language] = (langBytes[repo.language] || 0) + 1;
      }
    }
  }

  let totalCommits = 0;
  let totalPRs = 0;
  let totalIssues = 0;
  let totalContributions = 0;
  let currentStreak = 0;
  let longestStreak = 0;

  if (TOKEN) {
    const query = `
      query($login: String!) {
        user(login: $login) {
          contributionsCollection {
            totalCommitContributions
            totalPullRequestContributions
            totalIssueContributions
            restrictedContributionsCount
            contributionCalendar {
              totalContributions
              weeks {
                contributionDays {
                  date
                  contributionCount
                }
              }
            }
          }
        }
      }
    `;
    const gql = await ghFetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { login: USERNAME } }),
    });
    const cc = gql?.data?.user?.contributionsCollection;
    if (cc) {
      totalCommits =
        (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0);
      totalPRs = cc.totalPullRequestContributions || 0;
      totalIssues = cc.totalIssueContributions || 0;
      totalContributions = cc.contributionCalendar?.totalContributions || 0;
      const streaks = computeStreaks(cc.contributionCalendar?.weeks || []);
      currentStreak = streaks.current;
      longestStreak = streaks.longest;
    }
  }

  return {
    name: user.name || USERNAME,
    publicRepos: user.public_repos || nonForkRepos.length,
    followers: user.followers || 0,
    totalStars,
    totalForks,
    totalCommits,
    totalPRs,
    totalIssues,
    totalContributions,
    currentStreak,
    longestStreak,
    langBytes,
  };
}

function renderStatsSvg(stats) {
  const rows = [
    { label: "Total Contributions (1Y)", value: stats.totalContributions ? fmtNum(stats.totalContributions) : "Auto via Actions", icon: "⚡" },
    { label: "Total Commits (1Y)", value: stats.totalCommits ? fmtNum(stats.totalCommits) : "Auto via Actions", icon: "🔨" },
    { label: "Public Repositories", value: fmtNum(stats.publicRepos), icon: "📦" },
    { label: "Total Stars Earned", value: fmtNum(stats.totalStars), icon: "⭐" },
    { label: "Pull Requests & Issues", value: fmtNum(stats.totalPRs + stats.totalIssues), icon: "🔀" },
  ];

  const rowsMarkup = rows
    .map((row, idx) => {
      const y = 66 + idx * 24;
      return `
  <g transform="translate(26, ${y})">
    <text x="0" y="0" fill="#94A3B8" font-size="13" font-family="'Segoe UI', Ubuntu, Sans-Serif">${esc(row.icon)}  ${esc(row.label)}</text>
    <text x="275" y="0" fill="#F8FAFC" font-size="13" font-weight="700" text-anchor="end" font-family="'Segoe UI', Ubuntu, Sans-Serif">${esc(row.value)}</text>
  </g>`;
    })
    .join("");

  return `<svg width="495" height="195" viewBox="0 0 495 195" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(stats.name)}'s GitHub Stats">
  <defs>
    <linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#38BDF8" />
      <stop offset="100%" stop-color="#6366F1" />
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="494" height="194" rx="12" fill="#0D1117" stroke="#1E293B" />
  <text x="26" y="34" fill="#38BDF8" font-size="16" font-weight="700" font-family="'Segoe UI', Ubuntu, Sans-Serif">${esc(stats.name)}'s GitHub Stats</text>
  <text x="469" y="34" fill="#64748B" font-size="11" text-anchor="end" font-family="'Segoe UI', Ubuntu, Sans-Serif">@${esc(USERNAME)}</text>
  <line x1="26" y1="45" x2="469" y2="45" stroke="#1E293B" stroke-width="1" />
  ${rowsMarkup}
  <g transform="translate(335, 62)">
    <rect x="0" y="0" width="134" height="106" rx="10" fill="#111827" stroke="#1E293B" />
    <text x="67" y="26" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle" font-family="'Segoe UI', Ubuntu, Sans-Serif">CURRENT STREAK</text>
    <text x="67" y="58" fill="url(#accentGrad)" font-size="26" font-weight="800" text-anchor="middle" font-family="'Segoe UI', Ubuntu, Sans-Serif">${esc(stats.currentStreak)}d</text>
    <line x1="18" y1="70" x2="116" y2="70" stroke="#1E293B" stroke-width="1" />
    <text x="67" y="88" fill="#94A3B8" font-size="11" text-anchor="middle" font-family="'Segoe UI', Ubuntu, Sans-Serif">Longest: <tspan fill="#E2E8F0" font-weight="700">${esc(stats.longestStreak)}d</tspan></text>
  </g>
</svg>
`;
}

function renderLangsSvg(langBytes) {
  const entries = Object.entries(langBytes).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;

  const top = entries.slice(0, 5);
  const restBytes = entries.slice(5).reduce((s, [, v]) => s + v, 0);
  if (restBytes > 0) top.push(["Other", restBytes]);

  const barWidth = 443;
  let offset = 0;
  const barSegments = top
    .map(([lang, bytes]) => {
      const w = (bytes / total) * barWidth;
      const color = LANG_COLORS[lang] || LANG_COLORS.Other;
      const rect = `<rect x="${offset.toFixed(2)}" y="0" width="${Math.max(w, 2).toFixed(2)}" height="10" fill="${color}" />`;
      offset += w;
      return rect;
    })
    .join("");

  const legend = top
    .map(([lang, bytes], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 26 + col * 225;
      const y = 94 + row * 28;
      const pct = ((bytes / total) * 100).toFixed(1);
      const color = LANG_COLORS[lang] || LANG_COLORS.Other;
      return `
  <g transform="translate(${x}, ${y})">
    <circle cx="5" cy="-4" r="5" fill="${color}" />
    <text x="16" y="0" fill="#E2E8F0" font-size="13" font-weight="600" font-family="'Segoe UI', Ubuntu, Sans-Serif">${esc(lang)}</text>
    <text x="200" y="0" fill="#94A3B8" font-size="12" text-anchor="end" font-family="'Segoe UI', Ubuntu, Sans-Serif">${pct}%</text>
  </g>`;
    })
    .join("");

  return `<svg width="495" height="195" viewBox="0 0 495 195" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Most Used Languages">
  <defs>
    <clipPath id="barClip">
      <rect x="0" y="0" width="${barWidth}" height="10" rx="5" />
    </clipPath>
  </defs>
  <rect x="0.5" y="0.5" width="494" height="194" rx="12" fill="#0D1117" stroke="#1E293B" />
  <text x="26" y="34" fill="#38BDF8" font-size="16" font-weight="700" font-family="'Segoe UI', Ubuntu, Sans-Serif">Most Used Languages</text>
  <text x="469" y="34" fill="#64748B" font-size="11" text-anchor="end" font-family="'Segoe UI', Ubuntu, Sans-Serif">Auto-synced</text>
  <g transform="translate(26, 54)" clip-path="url(#barClip)">
    ${barSegments}
  </g>
  ${legend}
</svg>
`;
}

async function main() {
  const stats = await fetchStats();
  const outDir = path.resolve("assets");
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, "github-stats.svg"), renderStatsSvg(stats), "utf8");
  await fs.writeFile(path.join(outDir, "top-langs.svg"), renderLangsSvg(stats.langBytes), "utf8");
  console.log("Generated assets/github-stats.svg and assets/top-langs.svg for", USERNAME);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
