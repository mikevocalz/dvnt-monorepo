type EventShareData = { title: string; url: string };
type EventShareNavigator = {
  share?: (data: EventShareData) => Promise<void>;
  canShare?: (data: EventShareData) => boolean;
  clipboard?: { writeText: (text: string) => Promise<void> };
};

export async function copyEventShareLink(browser: EventShareNavigator, url: string): Promise<boolean> {
  try {
    if (!browser.clipboard?.writeText) return false;
    await browser.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

/** When the share sheet fails, wait for a new click rather than losing clipboard activation. */
export async function shareEventOnWeb(browser: EventShareNavigator, data: EventShareData) {
  try {
    if (browser.share && (!browser.canShare || browser.canShare(data))) {
      await browser.share(data);
      return "shared" as const;
    }
  } catch (error) {
    if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") {
      return "dismissed" as const;
    }
    return "manual" as const;
  }
  return await copyEventShareLink(browser, data.url) ? "copied" as const : "manual" as const;
}
