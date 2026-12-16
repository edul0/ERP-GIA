/**
 * Baixa um arquivo pelo navegador.
 * @param data O conteúdo do arquivo como Blob ou Uint8Array.
 * @param filename O nome do arquivo para download.
 */
export const downloadFile = async (data: Blob | Uint8Array, filename: string): Promise<void> => {
  const blob = data instanceof Uint8Array ? new Blob([data as any]) : data;
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
