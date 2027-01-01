import { useTranslation } from 'react-i18next';
import { Check, ExternalLink } from 'lucide-react';
import { formatDuration } from '../lib/videoTags';
import { YoutubeResult } from '../lib/youtubeFolders';

/** What a YouTube search found: tick the ones to add, or open one on YouTube to have a look first. */
export default function YouTubeResults({ results, picked, onToggle }: {
  results: YoutubeResult[];
  picked: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="yts-list">
      {results.map(v => {
        const on = picked.has(v.externalId);
        const length = formatDuration(v.durationSeconds);
        return (
          <li key={v.externalId} className={`yts-row${on ? ' is-on' : ''}`}>
            <button type="button" className="yts-pick" aria-pressed={on} onClick={() => onToggle(v.externalId)}>
              <span className="yts-thumb">
                <img src={`https://i.ytimg.com/vi/${v.externalId}/mqdefault.jpg`} alt="" loading="lazy" />
                {length && <span className="yts-length">{length}</span>}
              </span>
              <span className="yts-text">
                <span className="yts-title">{v.title}</span>
                <span className="yts-meta">
                  {v.channelName && <span className="yts-channel">{v.channelName}</span>}
                  {v.inLibrary && <span className="yts-here">{t('import.in_library')}</span>}
                </span>
              </span>
              <span className="yts-check" aria-hidden>{on && <Check size={14} strokeWidth={3} />}</span>
            </button>
            <a className="yts-open" href={v.url} target="_blank" rel="noopener noreferrer" aria-label={t('import.watch_on_youtube', { title: v.title })} title={t('import.watch_on_youtube_short')}>
              <ExternalLink size={16} />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
