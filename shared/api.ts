/** Files up to this size go to Bunny in one request; larger ones are sent in parts of this size. */
export const PART_SIZE = 32 * 1024 * 1024;
/** What the copy to Bunny can move within its one-hour limit, with room to spare. */
export const MAX_SIZE = 100e9;
export const THUMB_MAX = 1024 * 1024;

export type FileItem = {
  id: string;
  name: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  createdAt: number;
  url: string;
  thumbUrl: string | null;
  /** Null outside every folder. */
  folderId: string | null;
};

/** What the browser says about a file when it sends it. */
export type FileMeta = {
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
  thumb?: ThumbExt;
  folderId: string | null;
};
export type ThumbExt = 'webp' | 'jpg';

export type FilePage = { files: FileItem[]; next: string | null };
export type PendingUpload = {
  id: string;
  name: string;
  size: number;
  folderId: string | null;
  state: 'copying' | 'failed';
};
export type UploadStatus = { state: 'open' | 'copying' | 'failed' } | { state: 'done'; file: FileItem };
export type Folder = { id: string; name: string; files: number; bytes: number; coverUrl: string | null };
/** `files` and `folders` count what was picked for it. */
export type Share = { id: string; name: string; createdAt: number; files: number; folders: number };
/** What a visitor gets. `files` counts those outside its folders. */
export type SharedPage = { name: string; files: number; folders: Folder[] };
/** A published website. `slug` is the part of its address that can be chosen. */
export type Site = { id: string; slug: string; url: string; files: number; bytes: number; updatedAt: number };
export type Device = { id: string; label: string; usedAt: number; current: boolean };
export type Settings = {
  devices: Device[];
  purges: boolean;
  files: number;
  bytes: number;
  /** Every website's address, with a star for its name. */
  sites: string;
};
/** Large files are copied to their new name in the background; `job` says which copy to ask about. */
export type RenameResult = { file: FileItem } | { job: string };
export type RenameStatus = { state: 'working' | 'failed' } | { state: 'done'; file: FileItem };
