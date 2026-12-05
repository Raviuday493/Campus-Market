"use client";

import { useEffect } from "react";
import { rememberDeviceListing } from "@/lib/device-listings";

/** Saves this listing's management link on this device, so it can be found again from My listings. */
export function RememberListing({ id, token, title }: { id: string; token: string; title: string }) {
  useEffect(() => {
    rememberDeviceListing({ id, token, title });
  }, [id, token, title]);
  return null;
}
