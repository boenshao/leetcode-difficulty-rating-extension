const parse = (csv) => {
  /*
  Rating	ID	Title	Title ZH	Title Slug	Contest Slug	Problem Index
  3018.4940165727	1719	Number Of Ways To Reconstruct A Tree	重构一棵树的方案数	number-of-ways-to-reconstruct-a-tree	biweekly-contest-43	Q4
  2872.0290327119	1982	Find Array Given Subset Sums	从子集的和还原数组	find-array-given-subset-sums	weekly-contest-255	Q4
  */

  let lines = csv.split('\n'); // split rows by newline
  let headers = lines[0].split(/\t+/); // first row is headers, split cols by tab

  let json = {};
  for (let i = 1; i < lines.length; i++) {
    let row = lines[i].split(/\t+/); // data, split cols by tab
    // ID as key
    json[row[1]] = Object.fromEntries(headers.map((k, i) => [k, row[i]]));
  }

  return json;
};

const getRatings = async () => {
  const expire = 3600 * 24 * 1000; // cache for 1 day

  let items = await chrome.storage.local.get(['ratings', 'cacheTime']);
  if (
    items.ratings &&
    items.cacheTime &&
    Date.now() < items.cacheTime + expire
  ) {
    return items.ratings;
  }

  let ratings = parse(
    await fetch(
      'https://raw.githubusercontent.com/zerotrac/leetcode_problem_rating/main/ratings.txt'
    ).then((res) => res.text())
  );

  await chrome.storage.local.set({ ratings: ratings, cacheTime: Date.now() });
  lookingUpClist.clear();

  return ratings;
};

// id -> true while clist.by is being asked, false once it answered
const lookingUpClist = new Map();

const lookupClist = async (id, slug) => {
  lookingUpClist.set(id, true);
  let rating = await chrome.runtime.sendMessage(slug); // null if unavailable
  if (rating !== null) {
    let ratings = await getRatings();
    ratings[id] = { Rating: rating, Source: 'clist.by' };
    await chrome.storage.local.set({ ratings: ratings });
  }
  lookingUpClist.set(id, false);
  update();
};

// useClist: ask clist.by if zerotrac lacks the problem, only for the main
// problem of a problem page, so lists never cost a request per row
const replace = (ratings, title, difficulty, showNA, useClist = false) => {
  if (!title || !difficulty) return;

  let id = title.textContent.split('.')[0].trim();

  if (!ratings[id]) {
    // the slug is the same on leetcode.com and leetcode.cn, the title is not
    let slug = location.pathname.match(/^\/problems\/([^/]+)/)?.[1];
    if (useClist && !lookingUpClist.has(id)) lookupClist(id, slug);
    if (lookingUpClist.get(id)) return; // keep the original text while waiting
  }

  let rating = ratings[id]?.Rating;
  if (!rating && !showNA) return;

  // ratings from clist.by get a "c" suffix and a tooltip naming the source
  let source = ratings[id]?.Source ?? 'zerotrac';
  difficulty.textContent = difficulty.textContent.replace(
    /([Hh]ard|[Mm]ed\.|[Mm]edium|[Ee]asy|简单|中等|困难|\d{3,4}c?|N\/A)/,
    rating
      ? rating.split('.')[0] + (source === 'clist.by' ? 'c' : '') // truncate to integer
      : 'N/A' // no data available
  );
  if (rating) difficulty.title = `Rating from ${source}`;
};

const update = async () => {
  observer.disconnect();

  let ratings = await getRatings();
  let {showNA, clistEnabled} = await chrome.storage.local.get([
    'showNA',
    'clistEnabled',
  ]);
  // the switch is off: clist.by ratings stay cached but are not shown
  if (!clistEnabled) {
    for (let id in ratings) if (ratings[id].Source === 'clist.by') delete ratings[id];
  }

  let title;
  let difficulty;

  // leetcode.com/problemset/* and leetcode.cn/problemset/*
  document.querySelectorAll('[role="row"]').forEach((ele) => {
    title = ele.querySelector('[role="cell"]:nth-child(2) a');
    difficulty = ele.querySelector('[role="cell"]:nth-child(5) span');
    replace(ratings, title, difficulty, showNA);
  });

  // current leetcode.com/problems/*/ (2024+ DOM) with fallbacks for older
  // layouts. The difficulty badge now uses text-difficulty-* (also used on
  // leetcode.cn), so resolve title/difficulty first and call replace() once
  // to avoid processing the same difficulty element multiple times.
  title =
    document.querySelector('h1[data-e2e-locator="question-title"] a') ||
    document.querySelector('div > a.text-lg.text-label-1.font-medium') ||
    document.querySelector('div[data-cy="question-title"]') ||
    document.querySelector('div[class^="text-title-"]');
  difficulty =
    document.querySelector('div[class*="text-difficulty-"]') ||
    document.querySelector('div > div.text-sm.font-medium.capitalize') ||
    document.querySelector(
      'div[diff="easy"],div[diff="medium"],div[diff="hard"]'
    );
  replace(ratings, title, difficulty, showNA, clistEnabled);

  // leetcode.com/problem-list/*/
  document
    .querySelectorAll('div > a.group.flex-col, div > div.group.flex-col')
    .forEach((ele) => {
      title = ele.querySelector('.ellipsis.line-clamp-1');
      difficulty = ele.querySelector('p[class*="text-sd-"]');
      replace(ratings, title, difficulty, showNA);
    });

  observer.observe(document.body, {
    subtree: true,
    childList: true,
  });
};

let timer;
const debounce = (func, timeout) => {
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => func.apply(this, args), timeout);
  };
};

const observer = new MutationObserver((mutations) => {
  mutations.forEach(debounce(update, 300));
});

if (
  document.location.href.match(
    /^https?:\/\/(www.)?leetcode.(com|cn)\/(problemset|problems|problem-list)/
  )
) {
  observer.observe(document.body, {
    subtree: true,
    childList: true,
  });
}
