import { useEffect, useState } from "react";

const key = "devmind-workspace-widths";
const defaults = { navigation: 224, browse: 288 };
const bounds = {
  navigation: { min: 180, max: 320 },
  browse: { min: 240, max: 480 },
};

function readWidths() {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      navigation: validWidth(value?.navigation, "navigation"),
      browse: validWidth(value?.browse, "browse"),
    };
  } catch {
    return defaults;
  }
}

function validWidth(value: unknown, panel: keyof typeof bounds) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(
        Math.max(bounds[panel].min, Math.min(bounds[panel].max, value)),
      )
    : defaults[panel];
}

export function usePanelWidths(
  navigationOpen: boolean,
  browseOpen: boolean,
  detailsWidth: number,
) {
  const [widths, setWidths] = useState(readWidths);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  useEffect(() => {
    const save = () => {
      try {
        localStorage.setItem(key, JSON.stringify(widths));
      } catch {
        // Resizing remains available when storage is disabled.
      }
    };
    const timer = setTimeout(save, 120);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [widths]);

  // Reserve readable space for the center column before growing either panel.
  const budget = viewport - detailsWidth - 280;
  const navigation = navigationOpen
    ? Math.min(
        widths.navigation,
        Math.max(180, budget - (browseOpen ? widths.browse : 42)),
      )
    : 52;
  const browse = browseOpen
    ? Math.min(widths.browse, Math.max(240, budget - navigation))
    : 42;
  return {
    navigation,
    browse,
    limits: {
      navigation: {
        min: 180,
        max: Math.max(180, Math.min(320, budget - browse)),
      },
      browse: {
        min: 240,
        max: Math.max(240, Math.min(480, budget - navigation)),
      },
    },
    resize: (panel: keyof typeof widths, width: number) =>
      setWidths((current) => ({ ...current, [panel]: width })),
  };
}
