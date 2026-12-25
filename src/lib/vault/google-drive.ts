import { clearCachedDriveAccessToken } from "@/lib/firebase";
import type { VaultExportPayload } from "./backup-format";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const BACKUP_APP_TAG = "prompt-vault";

export type DriveBackupFile = {
  id: string;
  name: string;
  size: number;
  modifiedTime: string;
  createdTime?: string;
  description?: string;
};

export class DriveAuthError extends Error {
  constructor(message = "Google Drive session expired. Please reconnect.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

function parseDriveError(status: number, bodyText: string): Error {
  if (status === 401) {
    clearCachedDriveAccessToken();
    return new DriveAuthError();
  }
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      return new Error(parsed.error.message);
    }
  } catch {
    // Ignore non-JSON error body
  }
  return new Error(`Google Drive request failed (${status}).`);
}

export async function listDriveBackups(accessToken: string): Promise<DriveBackupFile[]> {
  const q = encodeURIComponent(
    `trashed = false and appProperties has { key='app' and value='${BACKUP_APP_TAG}' }`,
  );
  const fields = encodeURIComponent("files(id,name,size,modifiedTime,createdTime,description)");
  const url = `${DRIVE_API_BASE}/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=30`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  const data = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      size?: string | number;
      modifiedTime?: string;
      createdTime?: string;
      description?: string;
    }>;
  };
  return (data.files ?? [])
    .filter((file): file is typeof file & { id: string; name: string } => Boolean(file.id && file.name))
    .map((file) => ({
      id: file.id,
      name: file.name,
      size: typeof file.size === "string" ? Number(file.size) || 0 : Number(file.size) || 0,
      modifiedTime: file.modifiedTime || file.createdTime || new Date().toISOString(),
      ...(file.createdTime ? { createdTime: file.createdTime } : {}),
      ...(file.description ? { description: file.description } : {}),
    }));
}

export async function uploadDriveBackup(
  accessToken: string,
  payload: VaultExportPayload,
  filename: string,
  options?: { existingFileId?: string; description?: string },
): Promise<DriveBackupFile> {
  const boundary = `prompt_vault_${Date.now().toString(36)}`;
  const metadata: Record<string, unknown> = {
    name: filename,
    mimeType: "application/json",
    appProperties: {
      app: BACKUP_APP_TAG,
      schema: "prompt-vault-export-v1",
      scope: payload.scope?.type || "custom",
    },
    ...(options?.description ? { description: options.description } : {}),
  };

  const jsonBody = JSON.stringify(payload);
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonBody}\r\n` +
    `--${boundary}--`;

  const isUpdate = Boolean(options?.existingFileId);
  const fields = encodeURIComponent("id,name,size,modifiedTime,createdTime,description");
  const url = isUpdate
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(options!.existingFileId!)}?uploadType=multipart&fields=${fields}`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${fields}`;

  const res = await fetch(url, {
    method: isUpdate ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  const file = (await res.json()) as {
    id: string;
    name: string;
    size?: string | number;
    modifiedTime?: string;
    createdTime?: string;
    description?: string;
  };
  return {
    id: file.id,
    name: file.name,
    size: typeof file.size === "string" ? Number(file.size) || 0 : Number(file.size) || 0,
    modifiedTime: file.modifiedTime || file.createdTime || new Date().toISOString(),
    ...(file.createdTime ? { createdTime: file.createdTime } : {}),
    ...(file.description ? { description: file.description } : {}),
  };
}

export async function renameDriveBackup(
  accessToken: string,
  fileId: string,
  newName: string,
): Promise<DriveBackupFile> {
  const fields = encodeURIComponent("id,name,size,modifiedTime,createdTime,description");
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${fields}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ name: newName }),
  });
  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  const file = (await res.json()) as {
    id: string;
    name: string;
    size?: string | number;
    modifiedTime?: string;
    createdTime?: string;
    description?: string;
  };
  return {
    id: file.id,
    name: file.name,
    size: typeof file.size === "string" ? Number(file.size) || 0 : Number(file.size) || 0,
    modifiedTime: file.modifiedTime || file.createdTime || new Date().toISOString(),
    ...(file.createdTime ? { createdTime: file.createdTime } : {}),
    ...(file.description ? { description: file.description } : {}),
  };
}

export async function downloadDriveBackup(
  accessToken: string,
  fileId: string,
  options?: { signal?: AbortSignal },
): Promise<string> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  return res.text();
}

export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 204) {
    throw parseDriveError(res.status, await res.text());
  }
}
