import { useEffect, useRef, useState } from 'react';
import { profileStore } from '../lib/profileStorage';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import LibraryToolbar, { LibrarySort, LibraryView, SortPill } from '../components/library/LibraryToolbar';
import FiltersSheet from '../components/library/FiltersSheet';
import { FolderCard, FolderItem, FolderRow, VideoGridCard, VideoListRow } from '../components/library/LibraryCards';
import VideoDetailsModal from '../components/VideoDetailsModal';
import { EMPTY_LENGTH, isLengthActive, LengthRange, matchesLength, matchesLevel, matchesTags, matchesQuery, useFilterMatchMode, videoSearchFields } from '../lib/filters';
import { useLengthLabel } from '../components/library/LengthFilter';
import { useIsMobile } from '../lib/useIsMobile';
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, MoreHorizontal, Pin, RefreshCw, Sparkles, Pencil, Trash2 } from 'lucide-react';
import { setPinned, usePinnedFolders } from '../lib/pins';
import '../styles/library.css';
import { useMetaLabels } from '../lib/labels';
import { fromAlbumRouteParam, toAlbumRouteParam, toPosixPath, isExternalVideo, isExternalAlbumKey, isFavoritesAlbumKey, playlistIdFromAlbumKey } from '../lib/paths';
import { toggleVideoFavorite } from '../lib/favorites';
import { confirmDialog } from '../lib/confirm';
import { useAiAvailable } from '../lib/useAiAvailable';
import { inLibrary, Video } from '../types/video';
import { naturalCompare, sortVideos } from '../lib/videoSort';
import { timeAgo } from '../lib/dates';
import { useRootFolderName } from '../lib/rootFolder';
import { useSelection } from '../lib/selection';
import { useDragSelect } from '../lib/dragSelect';
import { bulkFavorite, cleanDescriptions } from '../lib/bulkActions';
import SelectionBar from '../components/library/SelectionBar';
import BulkTagEditor from '../components/library/BulkTagEditor';
import MoveToFolderModal from '../components/library/FolderPicker';
import { folderName, isYoutubeFolder, youtubeAlbumName } from '../lib/youtubeFolders';

const PAGE = 24;

export default function Album() {
  const { albumId } = useParams();
  const [videos, setVideos] = useState<Video[]>([]);
  // Picking several videos to tag at once (select mode).
  const selection = useSelection();
  // Sweep a box over the videos to pick many at once.
  const [videoArea, setVideoArea] = useState<HTMLDivElement | null>(null);
  useDragSelect(videoArea, () => selection.ids, selection.set);
  const picked = videos.filter(v => selection.ids.has(v.id));
  const [bulkOpen, setBulkOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [albumKey, setAlbumKey] = useState<string>('');
  // User-picked cover, or null to fall back to the first video's thumbnail.
  const [customImage, setCustomImage] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sortMode, setSortMode] = useState<LibrarySort>('az');
  // Folders sort by name or by how many videos they hold; videos by name or length.
  const [folderSort, setFolderSort] = useState<'az' | 'za' | 'most' | 'fewest'>('most');
  const [viewMode, setViewMode] = useState<LibraryView | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // Inside a folder that has subfolders, the videos list shows only the loose
  // ones until this is turned on — otherwise a folder of folders reads as a
  // flat wall of videos.
  const [includeSubfolders, setIncludeSubfolders] = useState(false);
  const [detailsVideo, setDetailsVideo] = useState<Video | null>(null);
  const [selectedEquipment, setSelectedEquipment] = useState<string[]>([]);
  const [selectedTrainingType, setSelectedTrainingType] = useState<string[]>([]);
  const [selectedBodyParts, setSelectedBodyParts] = useState<string[]>([]);
  const [selectedThemes, setSelectedThemes] = useState<string[]>([]);
  const [selectedIntensity, setSelectedIntensity] = useState<string[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<string[]>([]);
  const [selectedLength, setSelectedLength] = useState<LengthRange>(EMPTY_LENGTH);
  const lengthLabel = useLengthLabel();
  const navigate = useNavigate();
  const location = useLocation();
  const [matchMode, setMatchMode] = useFilterMatchMode();
  const labels = useMetaLabels();
  const { t, i18n } = useTranslation();
  const rootName = useRootFolderName();
  // Optional AI description clean-up for the whole album.
  const aiAvailable = useAiAvailable();

  useEffect(() => {
    const key = fromAlbumRouteParam(albumId);
    setAlbumKey(key);
    setCustomImage(profileStore.get(`albumImage:${key}`, { claim: true }));
    fetch('/api/library/videos')
      .then(r => r.json())
      .then((data: Video[]) => setVideos((data || []).filter(inLibrary)))
      .catch(err => console.error('Failed to load library videos:', err));
  }, [albumId]);

  // Read nested path from query (supports deep nesting): ?path=sub1%2Fsub2
  const searchParams = new URLSearchParams(location.search);
  const pathParam = searchParams.get('path');
  const currentSub = pathParam ? toPosixPath(decodeURIComponent(pathParam)) : null;

  // Determine base prefix for this view (main album or a deeper nested folder)
  const basePrefix = currentSub ? (albumKey === '.' ? currentSub : `${albumKey}/${currentSub}`) : (albumKey === '.' ? '' : albumKey);

  // The library folder itself (no prefix) holds everything in it: its own
  // videos plus every subfolder's, which "Include subfolders" then shows.
  const isUnderBase = (rel: string) => {
    const posix = toPosixPath(rel);
    if (!basePrefix) return true;
    return posix.startsWith(basePrefix + '/');
  };

  // An imported playlist is a flat album keyed by its playlist ID, not a real
  // folder: it has no path, no subfolders, and nothing to nest into.
  const isExternalAlbum = isExternalAlbumKey(albumKey);
  const playlistId = isExternalAlbum ? playlistIdFromAlbumKey(albumKey) : null;

  // Favourites is a flat, virtual album: every starred video from anywhere in
  // the library, with no path, no subfolders and nothing to rename or delete.
  const isFavoritesAlbum = isFavoritesAlbumKey(albumKey);
  // A whole folder can be pinned to the top of the Library (not a subfolder
  // inside it, nor Favourites, which is always first anyway).
  const pinnedKeys = usePinnedFolders();
  const canPin = !!albumKey && !currentSub;
  const isPinned = canPin && pinnedKeys.includes(albumKey);
  const isFlatAlbum = isExternalAlbum || isFavoritesAlbum;

  // Videos with no file on disk have an empty relative_path, which would match
  // the library-root prefix and show them alongside real files. Folder views
  // consider local videos only.
  const localVideos = videos.filter(v => !isExternalVideo(v));

  // Build subfolder map and mainVideos under current base
  const subMap = new Map<string, { key: string; count: number; sample?: Video }>();
  const mainVideos = isFavoritesAlbum
    ? videos.filter(v => v.is_favorite)
    : isExternalAlbum
      ? videos.filter(v => isExternalVideo(v) && (v.external_playlist_id || 'unknown') === playlistId)
      : localVideos.filter(v => isUnderBase(v.relative_path || ''));
  // apply filters to mainVideos later when showing
  for (const v of isFlatAlbum ? [] : localVideos) {
    const rel = toPosixPath(v.relative_path || '');
    const prefix = basePrefix ? basePrefix + '/' : '';
    if (!rel.startsWith(prefix)) continue;
    const remainder = rel.slice(prefix.length);
    const parts = remainder.split('/');
    const sub = parts.length > 1 ? parts[0] : '.'; // '.' files directly under base
    const cur = subMap.get(sub) || { key: sub, count: 0, sample: undefined };
    cur.count += 1;
    if (!cur.sample) cur.sample = v;
    subMap.set(sub, cur);
  }

  const subfolders = Array.from(subMap.entries()).filter(([k]) => k !== '.').map(([, v]) => v).sort((a, b) =>
      folderSort === 'most' ? b.count - a.count
      : folderSort === 'fewest' ? a.count - b.count
      : folderSort === 'za' ? naturalCompare(b.key, a.key)
      : naturalCompare(a.key, b.key));

  const filterCount = selectedEquipment.length + selectedTrainingType.length
    + selectedBodyParts.length + selectedThemes.length + selectedIntensity.length + selectedLevel.length + (isLengthActive(selectedLength) ? 1 : 0);
  const isFiltering = filterCount > 0 || q.trim().length > 0;

  /** Videos sitting directly in this folder, not in one of its subfolders. */
  const looseVideos = isFlatAlbum ? mainVideos : mainVideos.filter(v => {
    const rel = toPosixPath(v.relative_path || '');
    const remainder = basePrefix ? rel.slice(basePrefix.length + 1) : rel;
    return !remainder.includes('/');
  });

  // Searching or filtering always looks through the whole folder: hiding
  // matches in subfolders from a search would be a surprise.
  const scoped = (isFiltering || includeSubfolders || subfolders.length === 0)
    ? mainVideos
    : looseVideos;

  // Videos to display (apply all active filters)
  const filtered = scoped.filter(v => {
    if (!matchesQuery(videoSearchFields(v, labels), q)) return false;
    if (!matchesTags(v.equipment, selectedEquipment, matchMode)) return false;
    if (!matchesTags(v.training_type, selectedTrainingType, matchMode)) return false;
    if (selectedIntensity.length > 0 && !selectedIntensity.includes(v.intensity || '')) return false;
    if (!matchesLevel(v.level, selectedLevel)) return false;
    if (!matchesTags(v.body_parts, selectedBodyParts, matchMode)) return false;
    if (!matchesTags(v.themes, selectedThemes, 'any')) return false;
    if (!matchesLength(v.duration_seconds, selectedLength)) return false;
    return true;
  });
  const sorted = sortVideos(filtered, sortMode);

  // Held in state, not read from localStorage during render: writing to storage
  // alone doesn't re-render, so a newly picked cover wouldn't appear until the
  // page was navigated away from and back.
  const albumImage = customImage ?? (mainVideos[0]?.thumbnail_path ? `/thumbnails/${mainVideos[0].thumbnail_path}` : null);

  const updateVideo = (updated: Video) => {
    setVideos(prev => prev.map(v => (v.id === updated.id ? updated : v)));
  };

  // The playlist name is stored on every video in the album, so any of them
  // can supply it.
  // From the address too, so "From YouTube" has its name before its videos load.
  const playlistTitle = folderName({ id: playlistId, title: mainVideos[0]?.external_playlist_title }, t);
  // A folder made in the app isn't on YouTube: nothing to check, open or link to there.
  const isFolder = isYoutubeFolder(playlistId);
  const isPlaylist = Boolean(playlistId) && playlistId !== 'unknown' && !isFolder;

  const handleRenamePlaylist = async () => {
    if (!playlistId) return;
    const next = window.prompt(t(isFolder ? 'library.rename_folder' : 'library.rename_playlist'), playlistTitle);
    const trimmed = next?.trim();
    if (!trimmed || trimmed === playlistTitle) return;

    try {
      const res = await fetch(`/api/external/playlist/${encodeURIComponent(playlistId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed })
      });
      if (!res.ok) return;
      // Grouping keys off the playlist ID, so only the display name changes.
      setVideos(prev => prev.map(v =>
        (v.external_playlist_id || 'unknown') === playlistId
          ? { ...v, external_playlist_title: trimmed }
          : v
      ));
    } catch (err) {
      console.error('Failed to rename playlist:', err);
    }
  };

  // Check the YouTube playlist for videos added since: the same import, which
  // only adds what's new. What's already here (titles, tags, plans, progress)
  // stays as it is, and new videos are named the way the album was imported.
  // The album's ⋯ menu: closes on a click outside it or Escape.
  const [moreOpen, setMoreOpen] = useState(false);
  // The playlist on YouTube: to open it there, or copy its link (says "Copied" for a moment).
  const playlistUrl = playlistId && isPlaylist ? `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}` : null;
  const [copied, setCopied] = useState(false);
  const copyPlaylistLink = async () => {
    if (!playlistUrl) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(playlistUrl);
      ok = true;
    } catch {
      // No clipboard access (some browsers): the older way, through a hidden field.
      const field = document.createElement('textarea');
      field.value = playlistUrl;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      field.remove();
    }
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => { setCopied(false); setMoreOpen(false); }, 1200);
  };
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const away = (e: MouseEvent) => { if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [moreOpen]);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);
  const handleCheckForNew = async () => {
    if (!playlistId || checking) return;
    setChecking(true);
    setCheckResult(null);
    try {
      const res = await fetch('/api/external/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`, refresh: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        const key = `import.error_${data?.code || 'failed'}`;
        const translated = t(key);
        setCheckResult(translated === key ? t('import.error_failed') : translated);
        return;
      }
      const incoming = (data.videos || []) as Video[];
      setVideos(prev => {
        const byId = new Map(incoming.map(v => [v.id, v]));
        const kept = prev.map(v => byId.get(v.id) ?? v);
        const have = new Set(prev.map(v => v.id));
        return [...kept, ...incoming.filter(v => !have.has(v.id))];
      });
      // Gone from the playlist: out of the album (a plan keeps what it uses), so reload what's in the library.
      if (data.removedCount > 0) {
        const fresh = await (await fetch('/api/library/videos')).json() as Video[];
        setVideos((fresh || []).filter(inLibrary));
      }
      const parts = [
        data.addedCount > 0 ? t('library.check_new_added', { count: data.addedCount }) : '',
        data.removedCount > 0 ? t('library.check_new_removed', { count: data.removedCount }) : '',
      ].filter(Boolean);
      setCheckResult(parts.length ? parts.join(' · ') : t('library.check_new_none'));
    } catch {
      setCheckResult(t('import.error_failed'));
    } finally {
      setChecking(false);
    }
  };

  const handleDeletePlaylist = async () => {
    if (!playlistId) return;

    // Plans keep referencing deleted videos by ID; the schedule drops IDs it
    // can't resolve, so those entries just disappear from the plan. Say so
    // before deleting rather than letting a plan quietly shrink.
    let warning = '';
    try {
      const res = await fetch(`/api/external/playlist/${encodeURIComponent(playlistId)}/usage`);
      const usage = await res.json();
      if (usage?.planCount > 0) {
        warning = `\n\n${t(isFolder ? 'library.delete_folder_in_use' : 'library.delete_playlist_in_use', { count: usage.planCount })}`;
      }
    } catch {
      // Usage is advisory; a failed check shouldn't block the delete.
    }

    const ok = await confirmDialog({
      title: t(isFolder ? 'library.delete_folder' : 'library.delete_playlist'),
      message: `${t('library.delete_playlist_confirm', { name: playlistTitle })}${warning}`.trim(),
      confirmLabel: t('plans.delete'),
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/external/playlist/${encodeURIComponent(playlistId)}`, { method: 'DELETE' });
      if (!res.ok) return;
      navigate('/library');
    } catch (err) {
      console.error('Failed to delete playlist:', err);
    }
  };

  // Clean every description in this album (lib/bulkActions).
  const handleCleanDescriptions = () => cleanDescriptions(
    mainVideos,
    isFavoritesAlbum ? t('library.favorites') : isExternalAlbum ? playlistTitle : albumKey === '.' ? 'Root' : albumKey,
    t,
  );


  const isMobile = useIsMobile();
  const effectiveView: LibraryView = viewMode || (isMobile ? 'list' : 'grid');
  const displayed = sorted.slice(0, limit);
  const left = sorted.length - displayed.length;

  const albumTitle = isFavoritesAlbum
    ? t('library.favorites')
    : isExternalAlbum
    ? playlistTitle
    : (currentSub ? currentSub.split('/').slice(-1)[0] : albumKey === '.' ? rootName : albumKey);

  /** Library › album › each nested folder, each one navigable. */
  const crumbs = [
    { label: t('nav.library'), go: () => navigate('/library') },
    ...(isFlatAlbum ? [] : [{
      label: albumKey === '.' ? rootName : albumKey,
      go: () => navigate(`/library/${encodeURIComponent(toAlbumRouteParam(albumKey))}`),
    }]),
    ...(currentSub ? currentSub.split('/').map((part, i, all) => ({
      label: part,
      go: () => navigate(`/library/${encodeURIComponent(toAlbumRouteParam(albumKey))}?path=${encodeURIComponent(all.slice(0, i + 1).join('/'))}`),
    })) : []),
  ];

  const openSub = (key: string) => {
    const next = currentSub ? `${currentSub}/${key}` : key;
    navigate(`/library/${encodeURIComponent(toAlbumRouteParam(albumKey))}?path=${encodeURIComponent(next)}`);
  };

  const subfolderItems: FolderItem[] = subfolders.map(sub => ({
    key: sub.key,
    title: sub.key,
    cover: sub.sample?.thumbnail_path ? `/thumbnails/${sub.sample.thumbnail_path}` : null,
    count: sub.count,
    isExternal: false,
  }));

  const clearAll = () => {
    setSelectedEquipment([]); setSelectedTrainingType([]);
    setSelectedBodyParts([]); setSelectedThemes([]); setSelectedIntensity([]); setSelectedLevel([]); setSelectedLength(EMPTY_LENGTH); setQ('');
  };

  /** Path shown under a video title, relative to the folder being viewed. */
  const relMeta = (video: Video) => {
    // Favourites mixes every folder, so say where each video lives.
    if (isFavoritesAlbum) {
      if (isExternalVideo(video)) return youtubeAlbumName(video, t);
      const dirs = toPosixPath(video.relative_path || '').split('/').slice(0, -1);
      return dirs.length ? dirs.join(' / ') : rootName;
    }
    if (isExternalAlbum) return undefined;
    const rel = toPosixPath(video.relative_path || '');
    const remainder = basePrefix ? rel.slice(basePrefix.length + 1) : rel;
    const parts = remainder.split('/').slice(0, -1);
    return parts.length ? parts.join(' / ') : undefined;
  };

  return (
    <div className="lib">
      <div className="rx-wrap lib-folder-head">
        <nav className="lib-crumbs" aria-label={t('nav.library')}>
          {crumbs.map((crumb, i) => (
            <span key={`${crumb.label}-${i}`} className="lib-crumb">
              <button type="button" onClick={crumb.go} className={i === crumbs.length - 1 ? 'is-current' : ''}>
                {crumb.label}
              </button>
              {i < crumbs.length - 1 && <ChevronRight size={13} />}
            </span>
          ))}
        </nav>

        <div className="lib-folder-hero">
          <button
            type="button"
            className="lib-folder-back"
            aria-label={t('plans.builder_back')}
            onClick={() => navigate(-1)}
          >
            <ChevronLeft size={22} />
          </button>

          {albumImage
            ? <img className="lib-folder-hero-img" src={albumImage} alt="" />
            : <span className="lib-folder-hero-img" />}

          <div className="lib-folder-hero-text">
            <h1>{albumTitle}</h1>
            <div className="lib-head-meta">
              {[
                t('library.n_videos', { count: mainVideos.length }),
                subfolders.length ? t('library.n_subfolders', { count: subfolders.length }) : '',
              ].filter(Boolean).join(' · ')}
            </div>
          </div>

          <div className="lib-folder-actions">
            {/* A YouTube album: one action in sight, the rest in its ⋯ menu. */}
            {isExternalAlbum ? (
              <>
                {isPlaylist && (
                  <button type="button" className="lib-folder-action" onClick={handleCheckForNew} disabled={checking}>
                    <RefreshCw size={14} className={`lib-action-icon${checking ? ' lib-spin' : ''}`} />
                    <span>{checking ? t('library.check_new_checking') : t('library.check_new')}</span>
                  </button>
                )}
                <div className="lib-album-more" ref={moreRef}>
                  <button
                    type="button"
                    className={`lib-icon-btn${moreOpen ? ' is-on' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    title={t('library.more_actions')}
                    aria-label={t('library.more_actions')}
                    onClick={() => setMoreOpen(o => !o)}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                  {moreOpen && (
                    <div className="lib-album-menu" role="menu">
                      {playlistUrl && (
                        <>
                          <a role="menuitem" href={playlistUrl} target="_blank" rel="noopener noreferrer" onClick={() => setMoreOpen(false)}>
                            <ExternalLink size={16} />{t('library.open_on_youtube')}
                          </a>
                          <button type="button" role="menuitem" onClick={() => void copyPlaylistLink()}>
                            {copied ? <Check size={16} className="is-ok" /> : <Copy size={16} />}{copied ? t('library.link_copied') : t('library.copy_playlist_link')}
                          </button>
                          <div className="lib-album-menu-sep" role="separator" />
                        </>
                      )}
                      {canPin && (
                        <button type="button" role="menuitem" onClick={() => { setPinned(albumKey, !isPinned); setMoreOpen(false); }}>
                          <Pin size={16} />{t(isPinned ? 'library.pinned_to_top' : 'library.pin_to_top')}
                        </button>
                      )}
                      <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); void handleRenamePlaylist(); }}>
                        <Pencil size={16} />{t(isFolder ? 'library.rename_folder' : 'library.rename_playlist')}
                      </button>
                      {/* Only imported playlists carry descriptions worth cleaning up. */}
                      {aiAvailable && (
                        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); handleCleanDescriptions(); }}>
                          <Sparkles size={16} />{t('ai.cleanup_album')}
                        </button>
                      )}
                      <button type="button" role="menuitem" className="is-danger" onClick={() => { setMoreOpen(false); void handleDeletePlaylist(); }}>
                        <Trash2 size={16} />{t(isFolder ? 'library.delete_folder' : 'library.delete_playlist')}
                      </button>
                    </div>
                  )}
                </div>
              </>
            ) : canPin && (
              <button
                type="button"
                className={`lib-folder-action lib-folder-pin${isPinned ? ' is-on' : ''}`}
                aria-pressed={isPinned}
                onClick={() => setPinned(albumKey, !isPinned)}
              >
                <Pin size={14} className="lib-action-icon" />
                <span>{t(isPinned ? 'library.pinned_to_top' : 'library.pin_to_top')}</span>
              </button>
            )}
            {checkResult && <span className="lib-check-result" role="status">{checkResult}</span>}
          </div>
        </div>
      </div>

      <LibraryToolbar
        query={q}
        onQuery={value => { setQ(value); setLimit(PAGE); }}
        placeholder={t('library.search_in', { name: albumTitle })}
        filterCount={filterCount}
        onOpenFilters={() => setFiltersOpen(true)}
        view={effectiveView}
        onView={setViewMode}
        activeChips={[
          ...selectedEquipment.map(v => ({ key: `eq:${v}`, label: labels.equipment(v), category: 'gear' as const, remove: () => setSelectedEquipment(p => p.filter(x => x !== v)) })),
          ...selectedTrainingType.map(v => ({ key: `type:${v}`, label: labels.trainingType(v), category: 'type' as const, remove: () => setSelectedTrainingType(p => p.filter(x => x !== v)) })),
          ...selectedThemes.map(v => ({ key: `theme:${v}`, label: labels.theme(v), category: 'theme' as const, remove: () => setSelectedThemes(p => p.filter(x => x !== v)) })),
          ...selectedBodyParts.map(v => ({ key: `body:${v}`, label: labels.bodyPart(v), category: 'body' as const, remove: () => setSelectedBodyParts(p => p.filter(x => x !== v)) })),
          ...selectedIntensity.map(v => ({ key: `int:${v}`, label: labels.intensity(v), category: 'intensity' as const, remove: () => setSelectedIntensity(p => p.filter(x => x !== v)) })),
          ...selectedLevel.map(v => ({ key: `lvl:${v}`, label: labels.level(v), category: 'intensity' as const, remove: () => setSelectedLevel(p => p.filter(x => x !== v)) })),
          ...(isLengthActive(selectedLength) ? [{ key: 'length', label: lengthLabel(selectedLength), category: 'length' as const, remove: () => setSelectedLength(EMPTY_LENGTH) }] : []),
        ]}
        onClearAll={clearAll}
      />

      <div className="rx-wrap lib-body">
        {subfolderItems.length > 0 && (
          <section>
            <div className="lib-section-head">
              <h2>{t('library.subfolders')}</h2>
              <span className="lib-section-count">{subfolderItems.length}</span>
              <SortPill
                value={folderSort}
                onChange={setFolderSort}
                options={[
                  { value: 'az', label: t('library.sort_az') },
                  { value: 'za', label: t('library.sort_za') },
                  { value: 'most', label: t('library.sort_most_videos') },
                  { value: 'fewest', label: t('library.sort_fewest_videos') },
                ]}
              />
            </div>
            {/* A strip on a phone, so a folder with many subfolders doesn't
                push its videos off the screen entirely. */}
            {isMobile ? (
              <div className="lib-sub-strip">
                {subfolderItems.map(item => (
                  <FolderCard key={item.key} folder={item} onOpen={() => openSub(item.key)} />
                ))}
              </div>
            ) : effectiveView === 'grid' ? (
              <div className="lib-grid">
                {subfolderItems.map(item => (
                  <FolderCard key={item.key} folder={item} onOpen={() => openSub(item.key)} />
                ))}
              </div>
            ) : (
              <div className="lib-rows">
                {subfolderItems.map(item => (
                  <FolderRow key={item.key} folder={item} onOpen={() => openSub(item.key)} />
                ))}
              </div>
            )}
          </section>
        )}

        <section>
          <div className="lib-section-head">
            <h2>
              {isFiltering
                ? t('library.results')
                : subfolders.length && !includeSubfolders
                  ? t('library.loose_videos')
                  : t('library.all_videos')}
            </h2>
            <span className="lib-section-count">{sorted.length}</span>
            {!selection.selecting && <button type="button" className="sel-start" onClick={selection.start}>{t('library.select')}</button>}
            <SortPill
              value={sortMode}
              onChange={value => { setSortMode(value); setLimit(PAGE); }}
              options={[
                { value: 'az', label: t('library.sort_az') },
                { value: 'za', label: t('library.sort_za') },
                { value: 'size', label: t('library.sort_longest') },
                { value: 'small', label: t('library.sort_shortest') },
                { value: 'done', label: t('library.sort_most_done') },
                { value: 'undone', label: t('library.sort_least_done') },
                { value: 'newest', label: t('library.sort_newest') },
                { value: 'oldest', label: t('library.sort_oldest') },
              ]}
            />

            {subfolders.length > 0 && !isFiltering && (
              <button
                type="button"
                className="lib-scope"
                aria-pressed={includeSubfolders}
                onClick={() => { setIncludeSubfolders(v => !v); setLimit(PAGE); }}
              >
                <span className={`lib-scope-track${includeSubfolders ? ' is-on' : ''}`}>
                  <span className="lib-scope-knob" />
                </span>
                {t('library.include_subfolders')}
              </button>
            )}
          </div>

          {sorted.length === 0 ? (
            <div className="lib-empty">
              <div className="lib-empty-title">
                {isFiltering ? t('library.no_videos_match') : isFavoritesAlbum ? t('library.no_favorites') : t('library.no_loose_videos')}
              </div>
              <div className="lib-empty-hint">
                {isFiltering ? t('library.no_videos_match_hint') : isFavoritesAlbum ? t('library.no_favorites_hint') : t('library.no_loose_videos_hint')}
              </div>
            </div>
          ) : effectiveView === 'grid' ? (
            <div ref={setVideoArea} className={`lib-grid${selection.selecting ? ' is-selecting' : ''}`}>
              {displayed.map(video => (
                <VideoGridCard
                  key={video.id}
                  onSelect={() => selection.toggle(video.id)}
                  selected={selection.has(video.id)}
                  selecting={selection.selecting}
                  video={video}
                  meta={relMeta(video)}
                  note={video.added_at ? timeAgo(video.added_at, i18n.language) : undefined}
                  onOpen={() => setDetailsVideo(video)}
                  onPlay={() => navigate(`/player/${video.id}`)}
                  onInfo={() => setDetailsVideo(video)}
                  onFavorite={() => toggleVideoFavorite(video, setVideos)}
                />
              ))}
            </div>
          ) : (
            <div ref={setVideoArea} className={`lib-video-rows${selection.selecting ? ' is-selecting' : ''}`}>
              {displayed.map(video => (
                <VideoListRow
                  key={video.id}
                  onSelect={() => selection.toggle(video.id)}
                  selected={selection.has(video.id)}
                  selecting={selection.selecting}
                  video={video}
                  meta={relMeta(video)}
                  note={video.added_at ? timeAgo(video.added_at, i18n.language) : undefined}
                  onOpen={() => setDetailsVideo(video)}
                  onMenu={() => setDetailsVideo(video)}
                  onPlay={() => navigate(`/player/${video.id}`)}
                  onInfo={() => setDetailsVideo(video)}
                  onFavorite={() => toggleVideoFavorite(video, setVideos)}
                />
              ))}
            </div>
          )}

          {left > 0 && (
            <button type="button" className="lib-more" onClick={() => setLimit(l => l + PAGE)}>
              {t('library.show_more', { count: Math.min(PAGE, left), left })}
            </button>
          )}
        </section>
      </div>

      <FiltersSheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        equipment={selectedEquipment}
        onEquipment={setSelectedEquipment}
        trainingType={selectedTrainingType}
        onTrainingType={setSelectedTrainingType}
        bodyParts={selectedBodyParts}
        onBodyParts={setSelectedBodyParts}
        themes={selectedThemes}
        onThemes={setSelectedThemes}
        intensity={selectedIntensity}
        onIntensity={setSelectedIntensity}
        level={selectedLevel}
        onLevel={setSelectedLevel}
        length={selectedLength}
        onLength={setSelectedLength}
        matchMode={matchMode}
        onMatchMode={setMatchMode}
        onClearAll={clearAll}
        resultCount={filtered.length}
      />

      {selection.selecting && (
        <SelectionBar
          count={selection.ids.size}
          total={sorted.length}
          onSelectAll={() => selection.selectAll(sorted.map(v => v.id))}
          onClear={selection.clear}
          onEditTags={() => setBulkOpen(true)}
          onExit={selection.exit}
          allFavorite={picked.length > 0 && picked.every(v => v.is_favorite)}
          onFavorite={() => bulkFavorite(picked, setVideos, t)}
          onMove={mainVideos.some(isExternalVideo) ? () => setMoveOpen(true) : undefined}
          canMove={picked.some(isExternalVideo)}
          onCleanup={aiAvailable ? () => cleanDescriptions(picked, t('library.selection_label'), t, 'selection') : undefined}
        />
      )}
      {moveOpen && (
        <MoveToFolderModal
          videos={picked}
          onClose={() => setMoveOpen(false)}
          onMoved={(moved, change) => {
            setVideos(prev => prev.map(v => (moved.has(v.id) ? { ...v, ...change } : v)));
            setMoveOpen(false);
            selection.exit();
            // Everything moved out: the album is gone.
            if (isExternalAlbum && mainVideos.every(v => moved.has(v.id))) navigate('/library', { replace: true });
          }}
        />
      )}
      {bulkOpen && (
        <BulkTagEditor
          videos={videos.filter(v => selection.ids.has(v.id))}
          onClose={() => setBulkOpen(false)}
          onSaved={updated => {
            const byId = new Map(updated.map(v => [v.id, v]));
            setVideos(prev => prev.map(v => (byId.has(v.id) ? { ...v, ...byId.get(v.id)! } : v)));
            setBulkOpen(false);
            selection.exit();
          }}
        />
      )}
      {detailsVideo && (
        <VideoDetailsModal
          video={detailsVideo}
          onClose={() => setDetailsVideo(null)}
          onSaved={updateVideo}
        />
      )}
    </div>
  );
}
