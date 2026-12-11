export function pickerRowLabel(file: { path: string; label?: string }): string {
	return file.label?.trim() ? file.label : file.path;
}
