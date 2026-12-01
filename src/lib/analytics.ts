export interface AnalyticsConfig {
  umamiWebsiteId: string;
  clarityProjectId: string;
  pages: readonly string[];
}

export interface AnalyticsSettings {
  umamiWebsiteId?: string;
  clarityProjectId?: string;
}

export const analyticsFor = (config: AnalyticsConfig, pathname: string): AnalyticsSettings | undefined => {
  if (!config.pages.includes(pathname)) return undefined;
  const settings: AnalyticsSettings = {};
  if (config.umamiWebsiteId) settings.umamiWebsiteId = config.umamiWebsiteId;
  if (config.clarityProjectId) settings.clarityProjectId = config.clarityProjectId;
  return Object.keys(settings).length ? settings : undefined;
};
