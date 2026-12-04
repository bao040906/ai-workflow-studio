/**
 * Centralized Branding and Customization Configuration
 * Allows easy rebranding, white-labeling, and style customization without modifying components.
 */

export interface ProductBranding {
  name: string;
  shortName: string;
  tagline: string;
  version: string;
  author: string;
  website: string;
  repository: string;
  colors: {
    primary: string;
    primaryHover: string;
    accent: string;
    bgDark: string;
    bgLight: string;
  };
  logos: {
    icon16: string;
    icon32: string;
    icon48: string;
    icon128: string;
    svgLogo: string;
  };
}

export const BRANDING: ProductBranding = {
  name: "AI Workflow Studio",
  shortName: "AI Studio",
  tagline: "Visual AI Workflow Automation, Multi-Provider Generation & Motion Studio",
  version: "1.0.0",
  author: "AI Workflow Studio Team",
  website: "https://localhost:8080",
  repository: "https://github.com/ai-workflow-studio/ai-workflow-studio",
  colors: {
    primary: "#6366f1",
    primaryHover: "#4f46e5",
    accent: "#818cf8",
    bgDark: "#0f172a",
    bgLight: "#ffffff",
  },
  logos: {
    icon16: "icons/icon-16.png",
    icon32: "icons/icon-32.png",
    icon48: "icons/icon-48.png",
    icon128: "icons/icon-128.png",
    svgLogo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>`,
  },
};
