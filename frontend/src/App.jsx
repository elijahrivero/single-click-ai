import { useEffect, useMemo, useState } from "react";
import {
  apiErrorMessage,
  batchGenerate,
  createSchedule,
  deleteSchedule,
  fetchSchedule,
  fetchSocialSettings,
  generateContent,
  postNow,
  saveSocialSettings,
} from "./lib/api";
import {
  clearHistory,
  loadBrand,
  loadHistory,
  saveBrand,
  saveHistoryItem,
} from "./lib/storage";

const PLATFORMS = [
  { id: "instagram", label: "Instagram", hint: "Photo posts & captions" },
  { id: "linkedin", label: "LinkedIn", hint: "Professional updates" },
  { id: "twitter", label: "X (Twitter)", hint: "Short posts & threads" },
  { id: "tiktok", label: "TikTok", hint: "Hooks for short video" },
];

const TONES = [
  { id: "professional", label: "Professional" },
  { id: "playful", label: "Playful" },
  { id: "educational", label: "Teaching" },
  { id: "salesy", label: "Sales-focused" },
];

const MODES = [
  { id: "single", label: "One post" },
  { id: "carousel", label: "Carousel (several slides)" },
  { id: "thread", label: "Thread (several posts)" },
];

const TEMPLATES = [
  { id: "none", label: "Any style" },
  { id: "product_launch", label: "Launch something" },
  { id: "tip", label: "Share a tip" },
  { id: "behind_the_scenes", label: "Behind the scenes" },
  { id: "case_study", label: "Show results" },
  { id: "announcement", label: "Make an announcement" },
];

const ASPECTS = [
  { id: "1:1", label: "Square" },
  { id: "4:5", label: "Portrait" },
  { id: "9:16", label: "Story / Reel" },
  { id: "16:9", label: "Wide" },
];

const IMAGE_STYLES = [
  { id: "photo", label: "Photo" },
  { id: "illustration", label: "Illustration" },
  { id: "minimal", label: "Simple & clean" },
  { id: "brand", label: "Brand look" },
];

const CTA = [
  { id: "soft", label: "Gentle ask" },
  { id: "medium", label: "Clear ask" },
  { id: "strong", label: "Strong ask" },
];

const HASHTAGS = [
  { id: "none", label: "No hashtags" },
  { id: "niche", label: "Specific hashtags" },
  { id: "broad", label: "Popular hashtags" },
  { id: "mixed", label: "Mix of both" },
];

const defaultControls = {
  platform: "instagram",
  tone: "professional",
  audience: "",
  template: "none",
  mode: "single",
  cta_strength: "medium",
  hashtag_style: "mixed",
  aspect_ratio: "1:1",
  image_style: "photo",
};

function aspectCss(ratio) {
  const map = { "1:1": "1 / 1", "4:5": "4 / 5", "9:16": "9 / 16", "16:9": "16 / 9" };
  return map[ratio] || "1 / 1";
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function downloadImage(url, filename) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(objectUrl);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function SelectField({ label, help, value, onChange, options, disabled }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {help && <span className="field-help">{help}</span>}
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.id || opt} value={opt.id || opt}>
            {opt.label || opt}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function App() {
  const [topic, setTopic] = useState("");
  const [batchText, setBatchText] = useState("");
  const [controls, setControls] = useState(defaultControls);
  const [brand, setBrand] = useState(loadBrand);
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("Creating your post...");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [result, setResult] = useState(null);
  const [editHeadline, setEditHeadline] = useState("");
  const [editCaption, setEditCaption] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [schedule, setSchedule] = useState([]);
  const [scheduleDate, setScheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduleTime, setScheduleTime] = useState("09:00");
  const [autoPost, setAutoPost] = useState(true);
  const [social, setSocial] = useState(null);
  const [ayrshareKey, setAyrshareKey] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [postingMode, setPostingMode] = useState("dry_run");
  const [connected, setConnected] = useState({
    instagram: false,
    linkedin: false,
    twitter: false,
    tiktok: false,
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [page, setPage] = useState("home");

  async function refreshSchedule() {
    try {
      const data = await fetchSchedule();
      setSchedule(data.posts || []);
    } catch {
      // backend may be down
    }
  }

  async function refreshSocial() {
    try {
      const data = await fetchSocialSettings();
      setSocial(data);
      setPostingMode(data.posting_mode || "dry_run");
      setConnected(data.connected_platforms || connected);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshSchedule();
    refreshSocial();
  }, []);

  useEffect(() => {
    if (page === "calendar" || page === "connections") {
      refreshSchedule();
      refreshSocial();
    }
  }, [page]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const payloadBase = useMemo(() => ({ ...controls, brand }), [controls, brand]);

  function applyResult(data) {
    setResult(data);
    setEditHeadline(data.headline || "");
    setEditCaption(data.caption || "");
    setHistory(saveHistoryItem(data));
    setPage("home");
  }

  async function runGenerate(extra = {}) {
    const trimmed = (extra.topic ?? topic).trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setLoadingLabel(extra.label || "Creating your post...");
    setError("");

    try {
      const data = await generateContent({
        topic: trimmed,
        ...payloadBase,
        ...extra.fields,
      });
      applyResult(data);
      setToast(data.cached ? "Reused a saved result" : "Your post is ready");
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    await runGenerate();
  }

  async function handleBatch() {
    const topics = batchText
      .split("\n")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!topics.length || loading) return;

    setLoading(true);
    setLoadingLabel(`Creating ${topics.length} posts...`);
    setError("");

    try {
      const data = await batchGenerate({ topics, ...payloadBase });
      if (data.results?.length) {
        data.results.forEach((item) => saveHistoryItem(item));
        setHistory(loadHistory());
        applyResult(data.results[data.results.length - 1]);
      }
      const errCount = data.errors?.length || 0;
      setToast(`Done: ${data.count} posts created${errCount ? ` (${errCount} failed)` : ""}`);
      if (errCount && !data.count) {
        setError(data.errors.map((e) => `${e.topic}: ${e.error}`).join("\n"));
      }
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function regen(target) {
    if (!result || loading) return;
    await runGenerate({
      topic: result.topic || topic,
      label: target === "caption" ? "Rewriting the text..." : "Making a new image...",
      fields: {
        regenerate: target,
        previous_headline: editHeadline || result.headline,
        previous_caption: editCaption || result.caption,
        previous_image_prompt: result.image_prompt,
        use_cache: false,
      },
    });
  }

  function updateControl(key, value) {
    setControls((c) => ({ ...c, [key]: value }));
  }

  function updateBrand(key, value) {
    setBrand((b) => {
      const next = { ...b, [key]: value };
      saveBrand(next);
      return next;
    });
  }

  async function copyText(text, label = "Copied") {
    try {
      await navigator.clipboard.writeText(text);
      setToast(label);
    } catch {
      setToast("Could not copy");
    }
  }

  function exportMarkdown() {
    if (!result) return;
    const slides = (result.slides || []).map((s, i) => `${i + 1}. ${s}`).join("\n");
    const thread = (result.thread_posts || []).map((s, i) => `${i + 1}. ${s}`).join("\n");
    const md = [
      `# ${editHeadline}`,
      "",
      editCaption,
      "",
      slides ? `Slides:\n${slides}\n` : "",
      thread ? `Thread:\n${thread}\n` : "",
    ]
      .filter(Boolean)
      .join("\n");
    downloadText(`${(result.topic || "post").slice(0, 40)}.md`, md);
    setToast("File downloaded");
  }

  async function scheduleCurrent() {
    if (!result) return;
    const local = new Date(`${scheduleDate}T${scheduleTime}:00`);
    const scheduledAt = local.toISOString();

    try {
      await createSchedule({
        topic: result.topic || topic,
        headline: editHeadline,
        caption: editCaption,
        platform: result.platform || controls.platform,
        image_url: result.image_url || "",
        scheduled_at: scheduledAt,
        auto_post: autoPost,
      });
      await refreshSchedule();
      setToast(autoPost ? `Scheduled to auto-post ${scheduleDate} ${scheduleTime}` : `Saved for ${scheduleDate}`);
      setPage("calendar");
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  async function removeSchedule(id) {
    try {
      await deleteSchedule(id);
      await refreshSchedule();
      setToast("Removed from schedule");
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  async function handlePostNow(id) {
    try {
      const data = await postNow(id);
      await refreshSchedule();
      setToast(data.status === "success" ? "Posted" : data.result?.message || "Post failed");
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  async function handleSaveSocial(event) {
    event.preventDefault();
    try {
      const payload = {
        posting_mode: postingMode,
        connected_platforms: connected,
      };
      if (ayrshareKey.trim()) payload.ayrshare_api_key = ayrshareKey.trim();
      if (webhookUrl.trim()) payload.webhook_url = webhookUrl.trim();
      const data = await saveSocialSettings(payload);
      setSocial(data.settings);
      setAyrshareKey("");
      setWebhookUrl("");
      setToast("Connection settings saved");
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  function loadFromHistory(item) {
    setResult(item);
    setEditHeadline(item.headline || "");
    setEditCaption(item.caption || "");
    setTopic(item.topic || "");
    setControls((c) => ({
      ...c,
      platform: item.platform || c.platform,
      tone: item.tone || c.tone,
      mode: item.mode || c.mode,
      aspect_ratio: item.aspect_ratio || c.aspect_ratio,
      image_style: item.image_style || c.image_style,
    }));
    setPage("home");
    setToast("Opened saved post");
  }

  const weekDays = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d.toISOString().slice(0, 10);
    });
  }, []);

  const platformLabel = PLATFORMS.find((p) => p.id === controls.platform)?.label || "social";

  return (
    <div className="page">
      <div className="atmosphere" aria-hidden="true" />

      <main className="shell">
        <header className="hero">
          <p className="brand">Single-Click AI</p>
          <h1>Make a social post in one step</h1>
          <p className="lede">
            Type what your post is about. We’ll write the text and make a matching image.
          </p>
        </header>

        <nav className="simple-nav" aria-label="Main">
          <button type="button" className={page === "home" ? "nav-link active" : "nav-link"} onClick={() => setPage("home")}>
            Create post
          </button>
          <button type="button" className={page === "history" ? "nav-link active" : "nav-link"} onClick={() => setPage("history")}>
            Saved posts
          </button>
          <button type="button" className={page === "batch" ? "nav-link active" : "nav-link"} onClick={() => setPage("batch")}>
            Make several
          </button>
          <button type="button" className={page === "brand" ? "nav-link active" : "nav-link"} onClick={() => setPage("brand")}>
            My brand
          </button>
          <button type="button" className={page === "calendar" ? "nav-link active" : "nav-link"} onClick={() => setPage("calendar")}>
            My week
          </button>
          <button type="button" className={page === "connections" ? "nav-link active" : "nav-link"} onClick={() => setPage("connections")}>
            Connect accounts
          </button>
        </nav>

        {page === "home" && (
          <>
            <form className="compose" onSubmit={handleSubmit}>
              <div className="step">
                <p className="step-num">1</p>
                <div className="step-body">
                  <h2>What is the post about?</h2>
                  <p className="step-help">One idea is enough. Example: “tips for better morning routines”</p>
                  <input
                    id="topic"
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="Write your topic here..."
                    disabled={loading}
                    autoComplete="off"
                    autoFocus
                  />
                </div>
              </div>

              <div className="step">
                <p className="step-num">2</p>
                <div className="step-body">
                  <h2>Where will you post it?</h2>
                  <p className="step-help">This changes the writing style to fit the platform.</p>
                  <div className="platform-grid">
                    {PLATFORMS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={controls.platform === p.id ? "platform-card active" : "platform-card"}
                        disabled={loading}
                        onClick={() => updateControl("platform", p.id)}
                      >
                        <strong>{p.label}</strong>
                        <span>{p.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="step">
                <p className="step-num">3</p>
                <div className="step-body">
                  <button type="button" className="advanced-toggle" onClick={() => setShowAdvanced((v) => !v)}>
                    {showAdvanced ? "Hide extra options" : "Show extra options (optional)"}
                  </button>

                  {showAdvanced && (
                    <div className="advanced">
                      <p className="step-help">Only change these if you want more control.</p>
                      <div className="advanced-grid">
                        <SelectField
                          label="Voice"
                          help="How should it sound?"
                          value={controls.tone}
                          onChange={(v) => updateControl("tone", v)}
                          options={TONES}
                          disabled={loading}
                        />
                        <SelectField
                          label="Post type"
                          help="One post, slides, or a thread"
                          value={controls.mode}
                          onChange={(v) => updateControl("mode", v)}
                          options={MODES}
                          disabled={loading}
                        />
                        <SelectField
                          label="Post goal"
                          help="What kind of post is this?"
                          value={controls.template}
                          onChange={(v) => updateControl("template", v)}
                          options={TEMPLATES}
                          disabled={loading}
                        />
                        <SelectField
                          label="Call to action"
                          help="How strongly should we ask people to act?"
                          value={controls.cta_strength}
                          onChange={(v) => updateControl("cta_strength", v)}
                          options={CTA}
                          disabled={loading}
                        />
                        <SelectField
                          label="Hashtags"
                          value={controls.hashtag_style}
                          onChange={(v) => updateControl("hashtag_style", v)}
                          options={HASHTAGS}
                          disabled={loading}
                        />
                        <SelectField
                          label="Image shape"
                          value={controls.aspect_ratio}
                          onChange={(v) => updateControl("aspect_ratio", v)}
                          options={ASPECTS}
                          disabled={loading}
                        />
                        <SelectField
                          label="Image look"
                          value={controls.image_style}
                          onChange={(v) => updateControl("image_style", v)}
                          options={IMAGE_STYLES}
                          disabled={loading}
                        />
                      </div>
                      <label className="field full">
                        <span className="field-label">Who is this for?</span>
                        <span className="field-help">Optional. Example: busy parents, new founders</span>
                        <input
                          type="text"
                          value={controls.audience}
                          disabled={loading}
                          placeholder="Your audience"
                          onChange={(e) => updateControl("audience", e.target.value)}
                        />
                      </label>
                    </div>
                  )}

                  <button type="submit" className="big-generate" disabled={loading || !topic.trim()}>
                    {loading ? loadingLabel : `Create my ${platformLabel} post`}
                  </button>
                </div>
              </div>
            </form>

            {error && (
              <div className="error" role="alert">
                <strong>Something went wrong</strong>
                <p>{error}</p>
              </div>
            )}

            {result && (
              <section className="results" aria-live="polite">
                <div className="results-banner">
                  <h2>Your post is ready</h2>
                  <p>Edit anything below, then copy or download what you need.</p>
                </div>

                <div className="results-grid">
                  <div className="copy-panel">
                    <div className="result-block">
                      <div className="row-between">
                        <div>
                          <span className="eyebrow">Headline</span>
                          <p className="mini-help">The first line people notice</p>
                        </div>
                        <button type="button" className="ghost-btn" onClick={() => copyText(editHeadline, "Headline copied")}>
                          Copy
                        </button>
                      </div>
                      <textarea
                        className="edit-headline"
                        rows={2}
                        value={editHeadline}
                        onChange={(e) => setEditHeadline(e.target.value)}
                      />
                    </div>

                    <div className="result-block">
                      <div className="row-between">
                        <div>
                          <span className="eyebrow">Post text</span>
                          <p className="mini-help">Click inside to edit before posting</p>
                        </div>
                        <button type="button" className="ghost-btn" onClick={() => copyText(editCaption, "Post text copied")}>
                          Copy
                        </button>
                      </div>
                      <textarea
                        className="edit-caption"
                        rows={10}
                        value={editCaption}
                        onChange={(e) => setEditCaption(e.target.value)}
                      />
                    </div>

                    {!!result.slides?.length && (
                      <div className="result-block">
                        <span className="eyebrow">Carousel slides</span>
                        <p className="mini-help">Use one slide per image in your carousel</p>
                        <ol className="slide-list">
                          {result.slides.map((slide, idx) => (
                            <li key={`${idx}-${slide}`}>{slide}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {!!result.thread_posts?.length && (
                      <div className="result-block">
                        <span className="eyebrow">Thread posts</span>
                        <p className="mini-help">Post these in order</p>
                        <ol className="slide-list">
                          {result.thread_posts.map((post, idx) => (
                            <li key={`${idx}-${post}`}>{post}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    <div className="action-row">
                      <button type="button" className="secondary-btn" onClick={() => copyText(`${editHeadline}\n\n${editCaption}`, "Everything copied")}>
                        Copy all text
                      </button>
                      <button type="button" className="secondary-btn" disabled={loading} onClick={() => regen("caption")}>
                        Rewrite text
                      </button>
                      <button type="button" className="secondary-btn" disabled={loading} onClick={() => regen("image")}>
                        New image
                      </button>
                      <button type="button" className="secondary-btn" onClick={exportMarkdown}>
                        Download text file
                      </button>
                    </div>

                    <div className="schedule-row">
                      <label className="field">
                        <span className="field-label">Date</span>
                        <input type="date" value={scheduleDate} onChange={(e) => setScheduleDate(e.target.value)} />
                      </label>
                      <label className="field">
                        <span className="field-label">Time</span>
                        <input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} />
                      </label>
                      <label className="check-field">
                        <input
                          type="checkbox"
                          checked={autoPost}
                          onChange={(e) => setAutoPost(e.target.checked)}
                        />
                        <span>Post automatically when the time comes</span>
                      </label>
                      <button type="button" className="primary-btn" onClick={scheduleCurrent}>
                        Schedule post
                      </button>
                    </div>
                    <p className="mini-help">
                      {social?.status?.mode === "dry_run"
                        ? "Right now this is in safe test mode (no real social posting yet). Open Connect accounts to turn on live posting."
                        : `Live posting mode: ${social?.status?.mode || "unknown"}.`}
                    </p>
                  </div>

                  <figure className="image-panel">
                    <div className="row-between">
                      <div>
                        <span className="eyebrow">Image</span>
                        <p className="mini-help">Made to match your post</p>
                      </div>
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => downloadImage(result.image_url, `${(result.topic || "visual").slice(0, 30)}.jpg`)}
                      >
                        Download image
                      </button>
                    </div>
                    <img
                      src={result.image_url}
                      alt={`Image for: ${editHeadline}`}
                      style={{ aspectRatio: aspectCss(result.aspect_ratio) }}
                    />
                  </figure>
                </div>
              </section>
            )}
          </>
        )}

        {page === "batch" && (
          <section className="compose">
            <h2 className="page-title">Make several posts at once</h2>
            <p className="step-help">Put each idea on its own line. We’ll create a post for every line.</p>
            <textarea
              rows={8}
              value={batchText}
              disabled={loading}
              placeholder={"Morning routine tips\nProduct launch teaser\nFriday behind the scenes"}
              onChange={(e) => setBatchText(e.target.value)}
            />
            <button type="button" className="big-generate" disabled={loading || !batchText.trim()} onClick={handleBatch}>
              {loading ? loadingLabel : "Create these posts"}
            </button>
            {error && (
              <div className="error" role="alert">
                <strong>Something went wrong</strong>
                <p>{error}</p>
              </div>
            )}
          </section>
        )}

        {page === "brand" && (
          <section className="compose">
            <h2 className="page-title">My brand</h2>
            <p className="step-help">Fill this in once. Future posts will sound more like you.</p>
            <div className="advanced-grid">
              <label className="field">
                <span className="field-label">Brand or product name</span>
                <input
                  value={brand.product_name}
                  onChange={(e) => updateBrand("product_name", e.target.value)}
                  placeholder="e.g. Single-Click AI"
                />
              </label>
              <label className="field">
                <span className="field-label">Favorite colors</span>
                <input
                  value={brand.brand_colors}
                  onChange={(e) => updateBrand("brand_colors", e.target.value)}
                  placeholder="e.g. green and navy"
                />
              </label>
            </div>
            <label className="field full">
              <span className="field-label">How should your brand sound?</span>
              <textarea
                rows={3}
                value={brand.voice_notes}
                onChange={(e) => updateBrand("voice_notes", e.target.value)}
                placeholder="e.g. Friendly, clear, no hype"
              />
            </label>
            <label className="field full">
              <span className="field-label">Words to avoid</span>
              <input
                value={brand.banned_words}
                onChange={(e) => updateBrand("banned_words", e.target.value)}
                placeholder="e.g. synergy, revolutionary"
              />
            </label>
            <p className="step-help">Saved on this device automatically.</p>
          </section>
        )}

        {page === "history" && (
          <section className="compose">
            <div className="row-between">
              <div>
                <h2 className="page-title">Saved posts</h2>
                <p className="step-help">Tap one to open it again.</p>
              </div>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  setHistory(clearHistory());
                  setToast("Saved posts cleared");
                }}
              >
                Clear all
              </button>
            </div>
            {!history.length && <p className="empty">No saved posts yet. Create one and it will show up here.</p>}
            <ul className="history-list">
              {history.map((item) => (
                <li key={item.id || `${item.savedAt}-${item.headline}`}>
                  <button type="button" className="history-item" onClick={() => loadFromHistory(item)}>
                    <strong>{item.headline}</strong>
                    <span>
                      {item.platform} · {item.topic}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {page === "calendar" && (
          <section className="compose">
            <h2 className="page-title">My week</h2>
            <p className="step-help">
              Scheduled posts live here. If auto-post is on, the backend will publish them at the set time.
            </p>
            <div className="calendar-grid">
              {weekDays.map((day) => {
                const items = schedule.filter((s) => (s.date || s.scheduled_at?.slice(0, 10)) === day);
                return (
                  <div key={day} className="calendar-day">
                    <span className="eyebrow">{day}</span>
                    {items.length === 0 && <p className="empty-day">Nothing planned</p>}
                    {items.map((item) => (
                      <div key={item.id} className="calendar-card">
                        <strong>{item.headline}</strong>
                        <span>
                          {item.platform}
                          {item.scheduled_at ? ` · ${new Date(item.scheduled_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                        </span>
                        <span className={`status-pill status-${item.status || "scheduled"}`}>
                          {item.status || "scheduled"}
                          {item.auto_post ? " · auto" : ""}
                        </span>
                        {item.last_error && <span className="error-mini">{item.last_error}</span>}
                        <div className="card-actions">
                          <button type="button" className="ghost-btn" onClick={() => handlePostNow(item.id)}>
                            Post now
                          </button>
                          <button type="button" className="ghost-btn" onClick={() => removeSchedule(item.id)}>
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {page === "connections" && (
          <section className="compose">
            <h2 className="page-title">Connect social accounts</h2>
            <p className="step-help">
              Social networks don’t let apps post without approval. The easiest path is Ayrshare
              (one key for Instagram, LinkedIn, X, and TikTok) or a Zapier/Make webhook.
            </p>

            <form className="connection-form" onSubmit={handleSaveSocial}>
              <label className="field">
                <span className="field-label">How should we post?</span>
                <select value={postingMode} onChange={(e) => setPostingMode(e.target.value)}>
                  <option value="dry_run">Safe test mode (no real posts)</option>
                  <option value="ayrshare">Ayrshare (recommended for real posting)</option>
                  <option value="webhook">Webhook (Zapier / Make / n8n)</option>
                </select>
              </label>

              {postingMode === "ayrshare" && (
                <>
                  <p className="step-help">
                    1) Create an account at ayrshare.com
                    <br />
                    2) Connect your social profiles there
                    <br />
                    3) Paste your API key below
                    {social?.ayrshare_api_key_set ? ` (key saved${social.ayrshare_api_key_hint ? `: ${social.ayrshare_api_key_hint}` : ""})` : ""}
                  </p>
                  <label className="field">
                    <span className="field-label">Ayrshare API key</span>
                    <input
                      type="password"
                      value={ayrshareKey}
                      onChange={(e) => setAyrshareKey(e.target.value)}
                      placeholder={social?.ayrshare_api_key_set ? "Leave blank to keep current key" : "Paste API key"}
                    />
                  </label>
                </>
              )}

              {postingMode === "webhook" && (
                <label className="field">
                  <span className="field-label">Webhook URL</span>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder={social?.webhook_url_set ? "Leave blank to keep current URL" : "https://hooks.zapier.com/..."}
                  />
                </label>
              )}

              <div className="platform-toggles">
                <p className="field-label">Which accounts are connected?</p>
                {PLATFORMS.map((p) => (
                  <label key={p.id} className="check-field">
                    <input
                      type="checkbox"
                      checked={!!connected[p.id]}
                      onChange={(e) => setConnected((c) => ({ ...c, [p.id]: e.target.checked }))}
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
              </div>

              <button type="submit" className="big-generate">
                Save connection settings
              </button>
            </form>

            <div className="status-box">
              <p>
                <strong>Current mode:</strong> {social?.status?.mode || postingMode}
              </p>
              <p className="step-help">
                Keep the backend running for auto-posting. It checks every 30 seconds for due posts.
              </p>
            </div>
          </section>
        )}

        {toast && <div className="toast">{toast}</div>}
      </main>
    </div>
  );
}
