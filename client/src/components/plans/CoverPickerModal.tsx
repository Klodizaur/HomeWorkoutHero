import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ImagePlus, LayoutGrid } from 'lucide-react';
import { CoverCollage } from './PlanCards';
import Modal, { CloseButton } from '../modal/Modal';
import type { Video } from '../../types/video';

interface Props {
  planName: string;
  /** The cover the plan has now, if any. */
  currentUrl: string | null;
  blurred: boolean;
  loading: boolean;
  /** This plan's videos that have a thumbnail to pick from. */
  videos: Video[];
  uploading: boolean;
  onClose: () => void;
  onPick: (thumbnailPath: string) => void;
  onUpload: (file: File) => void;
  onBlur: (blur: boolean) => void;
  onRemove: () => void;
}

/**
 * Change a plan's cover: a collage of its first videos' pictures (what a plan
 * has until you pick something), one of its videos' pictures, or an image of
 * your own.
 */
export default function CoverPickerModal(props: Props) {
  const { planName, currentUrl, blurred, loading, videos, uploading, onClose } = props;
  const { t } = useTranslation();
  const [tab, setTab] = useState<'collage' | 'thumbnail' | 'upload'>(currentUrl ? 'thumbnail' : 'collage');
  const collage = [...new Set(videos.map(v => v.thumbnail_path).filter((p): p is string => Boolean(p)))].slice(0, 4).map(p => `/thumbnails/${p}`);
  const usingCollage = !currentUrl;

  return (
    <Modal width={640} onClose={onClose} busy={uploading} label={t('plans.set_background')}>
      <div className="md-head">
        <div className="md-head-text">
          <h2 className="md-title" style={{ fontSize: 22 }}>{t('plans.set_background')}</h2>
          <div className="md-sub">{planName}</div>
        </div>
        <CloseButton onClick={onClose} disabled={uploading} />
      </div>

      <div className="md-body cv-body" style={{ gap: 16 }}>
        <div className="rx-seg cv-tabs">
          <button type="button" className={tab === 'collage' ? 'is-on' : ''} onClick={() => setTab('collage')}>{t('plans.cover_collage')}</button>
          <button type="button" className={tab === 'thumbnail' ? 'is-on' : ''} onClick={() => setTab('thumbnail')}>{t('plans.cover_one_picture')}</button>
          <button type="button" className={tab === 'upload' ? 'is-on' : ''} onClick={() => setTab('upload')}>{t('plans.upload_image')}</button>
        </div>

        {tab === 'collage' ? (
          <div className="cv-collage">
            <div className="cv-collage-preview">
              {collage.length ? <CoverCollage thumbs={collage} /> : <LayoutGrid size={28} />}
            </div>
            <p className="md-text">{t('plans.cover_collage_note')}</p>
            <button type="button" className={`rx-btn${usingCollage ? '' : ' rx-btn--primary'} cv-collage-use`} disabled={usingCollage || collage.length === 0} onClick={props.onRemove}>
              {usingCollage ? <><Check size={16} />{t('plans.cover_collage_on')}</> : t('plans.cover_collage_use')}
            </button>
          </div>
        ) : (<>

        {/* The blur switch shows even before a cover is picked: it is a
            setting of the plan, and hiding it until the second visit meant
            most people never found it. */}
        {/* is-blurred previews the switch on the current cover and on every
            candidate, so you see the result before picking one. */}
        <div className={`cv-current${blurred ? ' is-blurred' : ''}`}>
          {currentUrl && <span className="cv-current-img"><img src={currentUrl} alt="" /></span>}
          <div className="cv-current-actions">
            <button type="button" className="cv-switch" aria-pressed={blurred} onClick={() => props.onBlur(!blurred)}>
              <span className={`lib-scope-track${blurred ? ' is-on' : ''}`}><span className="lib-scope-knob" /></span>
              {t('plans.blur_background')}
            </button>
          </div>
        </div>

        {tab === 'thumbnail' ? (
          loading ? (
            <p className="md-text">{t('plans.details_loading')}</p>
          ) : videos.length === 0 ? (
            <p className="md-text">{t('plans.builder_no_videos')}</p>
          ) : (
            <div className={`cv-grid${blurred ? ' is-blurred' : ''}`}>
              {videos.map(video => {
                const on = Boolean(currentUrl && video.thumbnail_path && currentUrl.endsWith(video.thumbnail_path));
                return (
                  <button
                    key={video.id}
                    type="button"
                    className={`cv-thumb${on ? ' is-on' : ''}`}
                    title={video.filename}
                    onClick={() => props.onPick(video.thumbnail_path as string)}
                  >
                    <img src={`/thumbnails/${video.thumbnail_path}`} alt={video.filename} loading="lazy" />
                    {on && <span className="cv-check"><Check size={14} /></span>}
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <label className={`cv-drop${uploading ? ' is-busy' : ''}`}>
            <ImagePlus size={26} />
            <strong>{uploading ? t('plans.builder_saving') : t('plans.cover_drop_title')}</strong>
            <span>{t('plans.cover_drop_note')}</span>
            <input
              type="file"
              accept="image/*"
              disabled={uploading}
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) props.onUpload(f);
              }}
            />
          </label>
        )}
        </>)}
      </div>
    </Modal>
  );
}
