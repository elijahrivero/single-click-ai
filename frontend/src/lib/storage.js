const HISTORY_KEY = "scai_history_v2";
const BRAND_KEY = "scai_brand_v2";
const SCHEDULE_KEY = "scai_schedule_v2";
const MAX_HISTORY = 40;

export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveHistoryItem(item) {
  const next = [
    { ...item, id: item.id || crypto.randomUUID(), savedAt: Date.now() },
    ...loadHistory().filter((h) => h.topic !== item.topic || h.headline !== item.headline),
  ].slice(0, MAX_HISTORY);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
  return [];
}

export function loadBrand() {
  try {
    return (
      JSON.parse(localStorage.getItem(BRAND_KEY) || "null") || {
        product_name: "",
        brand_colors: "",
        voice_notes: "",
        banned_words: "",
      }
    );
  } catch {
    return {
      product_name: "",
      brand_colors: "",
      voice_notes: "",
      banned_words: "",
    };
  }
}

export function saveBrand(brand) {
  localStorage.setItem(BRAND_KEY, JSON.stringify(brand));
}

export function loadSchedule() {
  try {
    return JSON.parse(localStorage.getItem(SCHEDULE_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveSchedule(items) {
  localStorage.setItem(SCHEDULE_KEY, JSON.stringify(items));
  return items;
}

export function addToSchedule(post, dateISO) {
  const items = [
    {
      id: crypto.randomUUID(),
      date: dateISO,
      topic: post.topic,
      headline: post.headline,
      caption: post.caption,
      platform: post.platform,
      image_url: post.image_url,
    },
    ...loadSchedule(),
  ];
  return saveSchedule(items);
}
