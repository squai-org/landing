import { analytics } from '../config/analytics';
import { SITE_URL } from '../config/site';
import type { AnalyticsSettings } from './analytics';

export type TrackData = Record<string, string | number | boolean>;

interface ScriptElement {
  async: boolean;
  src: string;
  dataset: Record<string, string | undefined>;
}

export interface ScriptHost {
  createElement(tag: 'script'): ScriptElement;
  head: { appendChild(node: ScriptElement): unknown };
}

interface ClarityFunction {
  (...args: unknown[]): void;
  q?: unknown[][];
}

interface AnalyticsWindow {
  umami?: { track(event: string, data?: TrackData): void };
  clarity?: ClarityFunction;
}

const analyticsWindow = () => (globalThis as { window?: AnalyticsWindow }).window;

const loadScript = (host: ScriptHost, src: string, dataset: Record<string, string> = {}) => {
  const script = host.createElement('script');
  script.async = true;
  script.src = src;
  Object.assign(script.dataset, dataset);
  host.head.appendChild(script);
};

const loadUmami = (host: ScriptHost, websiteId: string, hostname: string) =>
  loadScript(host, analytics.umamiScriptUrl, { websiteId, domains: hostname });

const loadClarity = (host: ScriptHost, projectId: string) => {
  const win = analyticsWindow();
  if (!win) return;
  win.clarity ??= (...args) => {
    (win.clarity!.q ??= []).push(args);
  };
  loadScript(host, `${analytics.clarityTagUrl}${projectId}`);
};

export const startAnalytics = (settings: AnalyticsSettings, hostname: string, host: ScriptHost) => {
  if (hostname !== new URL(SITE_URL).hostname) return;
  if (settings.umamiWebsiteId) loadUmami(host, settings.umamiWebsiteId, hostname);
  if (settings.clarityProjectId) loadClarity(host, settings.clarityProjectId);
};

export const track = (event: string, data?: TrackData) => {
  const win = analyticsWindow();
  if (!win) return;
  try {
    win.umami?.track(event, data);
  } catch {}
  try {
    win.clarity?.('event', event);
  } catch {}
};
