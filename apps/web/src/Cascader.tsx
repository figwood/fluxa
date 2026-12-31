import { useEffect, useRef, useState } from 'react';

export interface CascaderService {
  id: string;
  slug: string;
  name: string;
}

export interface CascaderTag {
  name: string;
  commitSha: string;
}

interface Props {
  index: number;
  services: CascaderService[];
  serviceId: string;
  targetVersion: string;
  tagsByService: Record<string, CascaderTag[]>;
  loadingServiceId?: string | null;
  onLoadTags: (serviceId: string) => void;
  onChange: (value: { serviceId: string; targetVersion: string }) => void;
}

export function ServiceVersionCascader({
  index,
  services,
  serviceId,
  targetVersion,
  tagsByService,
  loadingServiceId,
  onLoadTags,
  onChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const [activeServiceId, setActiveServiceId] = useState<string>(serviceId || services[0]?.id || '');
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const initial = serviceId || services[0]?.id || '';
    if (initial) {
      setActiveServiceId(initial);
      onLoadTags(initial);
    }
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open, serviceId, services, onLoadTags]);

  const selectedService = services.find((s) => s.id === serviceId);
  const activeTags = activeServiceId ? (tagsByService[activeServiceId] ?? []) : [];
  const isLoading = loadingServiceId === activeServiceId && !tagsByService[activeServiceId];

  function handleActivateService(svcId: string) {
    setActiveServiceId(svcId);
    onLoadTags(svcId);
  }

  return (
    <div className="cascader" ref={rootRef}>
      <div
        className={`cascader-trigger ${open ? 'open' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
      >
        <span className="cascader-slot-badge">#{index + 1}</span>
        {selectedService && targetVersion ? (
          <span className="cascader-value mono">
            {selectedService.slug} <span className="muted">/</span> {targetVersion}
          </span>
        ) : (
          <span className="cascader-placeholder">Select service / version</span>
        )}
        <div className="cascader-actions">
          {(serviceId || targetVersion) && (
            <button
              type="button"
              className="cascader-clear"
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange({ serviceId: '', targetVersion: '' });
              }}
            >
              ×
            </button>
          )}
          <span className="cascader-chevron">▾</span>
        </div>
      </div>

      {open && (
        <div className="cascader-menu">
          <div className="cascader-col">
            <div className="cascader-col-title">Service</div>
            {services.length === 0 ? (
              <div className="cascader-empty">No services in this system</div>
            ) : (
              services.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  className={`cascader-option ${activeServiceId === svc.id ? 'active' : ''}`}
                  onMouseEnter={() => handleActivateService(svc.id)}
                  onClick={() => handleActivateService(svc.id)}
                >
                  <span>{svc.name}</span>
                  <span className="cascader-arrow">›</span>
                </button>
              ))
            )}
          </div>
          <div className="cascader-col">
            <div className="cascader-col-title">Version</div>
            {!activeServiceId ? (
              <div className="cascader-empty">Hover or select a service</div>
            ) : isLoading ? (
              <div className="cascader-empty">Loading versions…</div>
            ) : activeTags.length === 0 ? (
              <div className="cascader-empty">No versions found</div>
            ) : (
              activeTags.map((tag) => {
                const isSelected = serviceId === activeServiceId && targetVersion === tag.name;
                return (
                  <button
                    key={tag.name}
                    type="button"
                    className={`cascader-option mono ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      onChange({ serviceId: activeServiceId, targetVersion: tag.name });
                      setOpen(false);
                    }}
                  >
                    <span>{tag.name}</span>
                    <span className="muted">{tag.commitSha}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
