export const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);   // Safari legge il file dopo il clic
};

export const downloadBackup = (data: unknown) =>
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `docuset-backup-${new Date().toLocaleDateString('sv-SE')}.json`);
