import { File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, type LucideIcon } from 'lucide-react';
import { splitName } from '../shared/names';

const KINDS: [name: string, icon: LucideIcon, extensions: RegExp][] = [
  ['image', FileImage, /^(png|jpe?g|gif|webp|avif|heic|heif|svg|bmp|tiff?|psd|raw|dng)$/],
  ['video', FileVideo, /^(mp4|mov|webm|mkv|avi|m4v)$/],
  ['audio', FileAudio, /^(mp3|wav|flac|ogg|m4a|aac|aiff?)$/],
  ['archive', FileArchive, /^(zip|jar|rar|7z|tar|t?gz|bz2|xz|zst|dmg|iso|pkg|apk)$/],
  ['text', FileText, /^(txt|md|pdf|docx?|pages|rtf|csv|xlsx?|pptx?|epub)$/],
  ['code', FileCode, /^(html?|css|jsx?|tsx?|json|py|rs|go|c|h|cpp|java|lua|sh|toml|ya?ml|xml|sql|gd|wasm)$/]
];

/** An icon for a file that has no picture, coloured by what it is. */
export function KindIcon({ name, type }: { name: string; type: string }) {
  const ext = splitName(name)[1].slice(1).toLowerCase();
  const kind =
    KINDS.find(([, , extensions]) => extensions.test(ext)) ?? KINDS.find(([kindName]) => type.startsWith(`${kindName}/`));
  const Icon = kind?.[1] ?? File;
  return <Icon className={`kind ${kind?.[0] ?? ''}`} strokeWidth={1.25} aria-hidden />;
}
