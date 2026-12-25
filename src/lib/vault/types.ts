export type MediaRef = {
  id: string;
  cacheKey: string;
  filename: string;
  mimeType: string;
  posterKey?: string;
  sourceVideoKey?: string;
  sourceVideoName?: string;
};

export type LoraSelection = {
  id: string;
  name: string;
  strength: number;
};

export type VaultItem = {
  id: string;
  name: string;
  prompt: string;
  hookedPrompts?: string;
  videoPrompts?: string[];
  loras?: LoraSelection[];
  favorited?: boolean;
  fromPreset?: boolean;
  images: MediaRef[];
};

export type Dataset = {
  id: string;
  name: string;
  importedAt: string;
  items: VaultItem[];
};

export type PresetTag = {
  id: string;
  name: string;
  info: string;
};

export type Thumbnail = {
  dataUrl: string;
  posterDataUrl?: string;
  width: number;
  height: number;
  type: string;
  size: number;
};

export type Preset = {
  id: string;
  title: string;
  prompt: string;
  createdAt: number;
  folderId?: string;
  thumbnail?: Thumbnail;
  starred?: boolean;
  tags?: PresetTag[];
};

export type Folder = {
  id: string;
  name: string;
  createdAt: number;
  parentId?: string;
};

export type Screen =
  | { name: "vault" }
  | { name: "favorites" }
  | { name: "blank" }
  | { name: "presets" }
  | { name: "card"; id: string }
  | { name: "preset"; id: string };

export type SystemFolderKind = "drive-transfer" | "transferred-to-drive" | "restored";

export type LibraryFolder = {
  id: string;
  name: string;
  parentId: string | null;
  cardIds: string[];
  thumbnailKey?: string;
  system?: SystemFolderKind;
  createdAt: number;
};

export const DATASET_KEY = "prompt-vault-imported-datasets-v1";
export const LIBRARY_FOLDERS_KEY = "prompt-vault-library-folders-v1";
export const UI_KEY = "prompt-vault-ui-v1";
export const DB_NAME = "prompt-vault-app-v1";
export const BLOB_STORE = "blobs";
export const PRESET_STORE = "presets";
export const FOLDER_STORE = "folders";
