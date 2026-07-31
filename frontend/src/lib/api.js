import axios from "axios";

const BASE = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export async function generateContent(payload) {
  const { data } = await axios.post(`${BASE}/api/v1/generate`, payload);
  return data;
}

export async function batchGenerate(payload) {
  const { data } = await axios.post(`${BASE}/api/v1/batch`, payload);
  return data;
}

export async function fetchUsage() {
  const { data } = await axios.get(`${BASE}/api/v1/usage`);
  return data;
}

export async function fetchSchedule() {
  const { data } = await axios.get(`${BASE}/api/v1/schedule`);
  return data;
}

export async function createSchedule(payload) {
  const { data } = await axios.post(`${BASE}/api/v1/schedule`, payload);
  return data;
}

export async function deleteSchedule(postId) {
  const { data } = await axios.delete(`${BASE}/api/v1/schedule/${postId}`);
  return data;
}

export async function postNow(postId) {
  const { data } = await axios.post(`${BASE}/api/v1/schedule/${postId}/post-now`);
  return data;
}

export async function fetchSocialSettings() {
  const { data } = await axios.get(`${BASE}/api/v1/social/settings`);
  return data;
}

export async function saveSocialSettings(payload) {
  const { data } = await axios.put(`${BASE}/api/v1/social/settings`, payload);
  return data;
}

export function apiErrorMessage(err) {
  let detail =
    err.response?.data?.detail ||
    err.message ||
    "Something went wrong while generating content.";

  if (!err.response && (err.code === "ERR_NETWORK" || err.message === "Network Error")) {
    detail =
      `Cannot reach the API at ${BASE}. Check that the backend is deployed and VITE_API_URL is set.`;
  }

  return typeof detail === "string" ? detail : JSON.stringify(detail);
}
