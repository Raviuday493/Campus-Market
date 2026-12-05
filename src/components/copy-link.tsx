"use client";

import { useState } from "react";

/** Shows the full private link and copies it. The link is also selectable by hand. */
export function CopyLink({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    const full = `${window.location.origin}${path}`;
    setUrl(full);
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
    } catch {
      setCopied(false); // the link is shown below to copy by hand
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={copy} className="btn-primary">
        {copied ? "Copied" : "Copy my private link"}
      </button>
      {url && (
        <input
          readOnly
          value={url}
          aria-label="Your private management link"
          onFocus={(e) => e.currentTarget.select()}
          className="input font-mono text-xs"
        />
      )}
    </div>
  );
}
