import "server-only";
import { cloudinaryConfig, cloudinaryUrl, type PhotoWidth } from "./cloudinary";

/**
 * Props for <Image> (src, unoptimized) for a stored photo name. Cloudinary
 * resizes and converts photos itself, so Next.js doesn't optimise them again.
 */
export function photo(name: string, width: PhotoWidth) {
  const cloud = cloudinaryConfig();
  return cloud
    ? { src: cloudinaryUrl(cloud.cloudName, name, width), unoptimized: true }
    : { src: `/uploads/${name}`, unoptimized: false };
}
