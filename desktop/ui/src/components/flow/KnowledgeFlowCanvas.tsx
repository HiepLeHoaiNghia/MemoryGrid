// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { Compass, FileText, ChevronRight, Maximize2, Smartphone, Monitor, Search, X, Folder, FolderOpen } from 'lucide-react';
import { CometPath } from './CometPath';
import { t, tn } from '../../lib/i18n/core.ts';
import styles from './flow-motion.module.css';
// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b: the note list is read live, no static snapshot)

export interface FlowDocItem {
  id: string;
  title: string;
  path: string;
  room: string;
  snippet?: string;
  color?: string;
}

interface KnowledgeFlowCanvasProps {
  catalog: CatalogEntry[]; // the notes of the vault, read live by the brain tab (GET /api/brain)
  onSelectDoc: (doc: FlowDocItem) => void;
  selectedDocPath?: string;
  filterQuery?: string;
  mode?: 'desktop' | 'mobile';
  resetTrigger?: number;
  /** The vault is the person's own folders (the engine app), not the private repository: no `00-guide-index.md` hub, and it opens no note. */
  ownVault?: boolean;
}

interface CatalogEntry {
  id: string;
  title: string;
  path: string;
  room: string;
}

function smartMatch(entry: CatalogEntry, query: string): boolean {
  if (!query || !query.trim()) return false;
  const normQuery = query.toLowerCase().replace(/[-_]/g, ' ').trim();
  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;

  const target = (entry.title + ' ' + entry.path).toLowerCase().replace(/[-_]/g, ' ');
  return tokens.every((tok) => target.includes(tok));
}

interface SubfolderGroup {
  name: string;
  files: CatalogEntry[];
}

interface Tier1Folder {
  id: string;
  label: string;
  title: string;
  color: string;
  icon: string;
  y: number;
  totalCount: number;
  subfolders: SubfolderGroup[];
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 6, threshold T10); living-docs-exempt — see the plan
// The private repository keeps its notes in four known folders, so its map has five fixed zones. Any other vault (the engine app) has the person's own folders:
// one zone per first folder, in the order they come.
const PRIVATE_ROOMS: Record<string, true> = { knowledge: true, docs: true, learning: true, plans: true };
export const ZONE_COLORS = ['#06b6d4', '#ec4899', '#f59e0b', '#a855f7', '#10b981', '#3b82f6', '#ef4444', '#84cc16']; // plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 2): the tree view uses the same colours

function isOwnVault(catalog: CatalogEntry[]): boolean {
  return catalog.some((item) => !Object.prototype.hasOwnProperty.call(PRIVATE_ROOMS, item.room));
}

function ownFolderZones(catalog: CatalogEntry[]) {
  const rooms: string[] = [];
  for (const item of catalog) if (!rooms.includes(item.room)) rooms.push(item.room);
  return rooms.map((room, i) => ({ id: room, label: `${room}/`, title: room, color: ZONE_COLORS[i % ZONE_COLORS.length], icon: '📁', y: -210 + i * 80 }));
}

// Build 3-Tier Hierarchy from Vault Catalog
function buildVaultHierarchy(catalog: CatalogEntry[]): Tier1Folder[] {
  const generic = isOwnVault(catalog);
  const rootConfigs = generic ? ownFolderZones(catalog) : [
    { id: 'knowledge', label: 'knowledge/', title: t('Tri Thức & Quy Ước'), color: '#06b6d4', icon: '📘', y: -210 },
    { id: 'plans', label: 'plans/', title: t('Kế Hoạch & Roadmap'), color: '#ec4899', icon: '📋', y: -130 },
    { id: 'decisions', label: 'docs/decisions/', title: t('Quyết Định Kiến Trúc (ADRs)'), color: '#f59e0b', icon: '⚖️', y: -50 },
    { id: 'learning', label: 'learning/', title: t('Bài Học Kinh Nghiệm'), color: '#a855f7', icon: '🧠', y: 30 },
    { id: 'docs', label: 'docs/', title: t('Đặc Tả & RFC (Docs)'), color: '#10b981', icon: '📄', y: 110 },
    // plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b): the "Mã nguồn & Tooling" zone held 4 files typed into the code; the list has only notes, so it is gone
  ];

  const subfoldersMap: Record<string, Record<string, CatalogEntry[]>> = {};
  rootConfigs.forEach((rf) => {
    subfoldersMap[rf.id] = {};
  });

  catalog.forEach((item) => {
    const p = item.path;
    let zoneId = 'knowledge';
    let sub = 'general';

    if (generic) {
      // path is `<vault>/<folder>/<sub folder>/.../<file>`; the zone is the first folder, the group the second.
      zoneId = item.room;
      const parts = p.split('/');
      sub = parts.length > 3 ? parts[2] : 'general';
    } else if (p.startsWith('knowledge/')) {
      zoneId = 'knowledge';
      const parts = p.split('/');
      sub = parts.length > 2 ? parts[1] : 'root-notes';
    } else if (p.startsWith('plans/')) {
      zoneId = 'plans';
      const parts = p.split('/');
      sub = parts.length > 2 ? parts[1] : 'active-tickets';
    } else if (p.includes('decisions/')) {
      zoneId = 'decisions';
      sub = 'adrs';
    } else if (p.startsWith('learning/')) {
      zoneId = 'learning';
      sub = 'lessons';
    } else if (p.startsWith('docs/')) {
      zoneId = 'docs';
      const parts = p.split('/');
      sub = parts.length > 2 ? parts[1] : 'features';
    }

    if (!subfoldersMap[zoneId][sub]) {
      subfoldersMap[zoneId][sub] = [];
    }
    subfoldersMap[zoneId][sub].push(item);
  });


  return rootConfigs.map((rf) => {
    const rawSubs = subfoldersMap[rf.id] || {};
    const subsArray = Object.entries(rawSubs)
      .map(([name, files]) => ({
        name,
        fileCount: files.length,
        files
      }))
      .sort((a, b) => b.fileCount - a.fileCount);

    const totalCount = subsArray.reduce((acc, s) => acc + s.fileCount, 0);

    return {
      ...rf,
      totalCount,
      subfolders: subsArray
    };
  });
}

export function KnowledgeFlowCanvas({
  catalog,
  onSelectDoc,
  selectedDocPath,
  filterQuery = '',
  mode = 'desktop',
  resetTrigger = 0,
  ownVault = false
}: KnowledgeFlowCanvasProps) {
  const [activeTier1, setActiveTier1] = useState<string>('knowledge');
  const [activeTier2, setActiveTier2] = useState<string>('ai-engineering');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1.0);
  const [isDragging, setIsDragging] = useState(false);
  const [drawerSubfolder, setDrawerSubfolder] = useState<SubfolderGroup | null>(null);
  const [drawerSearch, setDrawerSearch] = useState('');
  const lastMousePos = useRef({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  // Parse 3-tier hierarchy from catalog
  const hierarchy = useMemo(() => {
    return buildVaultHierarchy(catalog);
  }, [catalog]);

  // Find active Tier 1 folder
  const currentTier1 = useMemo(() => {
    return hierarchy.find((f) => f.id === activeTier1) || hierarchy[0];
  }, [hierarchy, activeTier1]);

  // Find active Tier 2 subfolder
  const currentTier2 = useMemo(() => {
    const found = currentTier1.subfolders.find((s) => s.name === activeTier2);
    return found || currentTier1.subfolders[0] || null;
  }, [currentTier1, activeTier2]);

  // Filtered files when searching across all files
  const searchResults = useMemo(() => {
    if (!filterQuery.trim()) return null;
    const raw = catalog;
    return raw.filter((f) => smartMatch(f, filterQuery)).slice(0, 8);
  }, [filterQuery, catalog]);

  // Auto-navigate to matching branch when search query changes
  useEffect(() => {
    if (!filterQuery.trim()) return;
    const raw = catalog;
    const firstMatch = raw.find((f) => smartMatch(f, filterQuery));
    if (firstMatch) {
      let zoneId = 'knowledge';
      let subName = 'general';
      const p = firstMatch.path;
      if (p.startsWith('knowledge/')) {
        zoneId = 'knowledge';
        const parts = p.split('/');
        subName = parts.length > 2 ? parts[1] : 'root-notes';
      } else if (p.startsWith('plans/')) {
        zoneId = 'plans';
        const parts = p.split('/');
        subName = parts.length > 2 ? parts[1] : 'active-tickets';
      } else if (p.includes('decisions/')) {
        zoneId = 'decisions';
        subName = 'adrs';
      } else if (p.startsWith('learning/')) {
        zoneId = 'learning';
        subName = 'lessons';
      } else if (p.startsWith('docs/')) {
        zoneId = 'docs';
        const parts = p.split('/');
        subName = parts.length > 2 ? parts[1] : 'features';
      }

      setActiveTier1(zoneId);
      setActiveTier2(subName);
    }
  }, [filterQuery, catalog]);
  // Root Hub Node (Column 0, Stage 0)
  const rootHub = useMemo(() => ({
    id: 'root-guide-index',
    title: ownVault ? t('Kho ghi chú') : '00-guide-index.md',
    subtitle: ownVault ? t('GỐC') : 'ROOT COGNITIVE ROUTER',
    icon: '🧭',
    x: -420,
    y: -24,
    w: 185,
    h: 48,
    color: '#38bdf8',
    path: 'knowledge/00-guide-index.md',
    // plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b): the old text named 160.145 drawers of the old memory hub
    snippet: t('Điểm vào của vault: bảng ánh xạ ý định của người dùng sang tài liệu phương pháp luận tương ứng.')
  }), [ownVault]);

  // Compute 4-Column Coordinates: Col 0 (Root), Col 1 (Tier 1), Col 2 (Tier 2), Col 3 (Tier 3)
  const { tier1Nodes, tier2Nodes, tier3Nodes, allEdges } = useMemo(() => {
    // 1. Column 1: Tier 1 Root Folders (x = -200)
    const t1Nodes = hierarchy.map((rf) => ({
      id: `t1-${rf.id}`,
      tier1Id: rf.id,
      label: rf.label,
      title: rf.title,
      color: rf.color,
      icon: rf.icon,
      totalCount: rf.totalCount,
      subfolderCount: rf.subfolders.length,
      isActive: rf.id === currentTier1.id,
      x: -210,
      y: rf.y,
      w: 195,
      h: 42
    }));

    // 2. Column 2: Tier 2 Subfolders (x = 35)
    // If searching, prioritize subfolders containing matching files!
    let visibleSubfolders = currentTier1.subfolders;
    if (filterQuery.trim()) {
      const q = filterQuery.trim();
      const matchingSubs = currentTier1.subfolders.filter((sub) =>
        sub.files.some((f) => smartMatch(f, q)) || sub.name.toLowerCase().includes(q.toLowerCase())
      );
      if (matchingSubs.length > 0) {
        visibleSubfolders = matchingSubs;
      }
    }
    const displaySubs = visibleSubfolders.slice(0, 6);
    const subCount = displaySubs.length;
    const t2Nodes = displaySubs.map((sub, sIdx) => {
      const subY = (sIdx - (subCount - 1) / 2) * 44;
      return {
        id: `t2-${sub.name}`,
        subName: sub.name,
        fileCount: sub.fileCount,
        color: currentTier1.color,
        isActive: currentTier2?.name === sub.name,
        subfolderData: sub,
        x: 35,
        y: subY,
        w: 205,
        h: 36
      };
    });

// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
    // 3. Column 3: Tier 3 Leaf Files (x = 270)
    // Files ALWAYS follow currentTier2 (the active subfolder selected by the user)!
    let rawFiles: CatalogEntry[] = [];
    if (currentTier2 && currentTier2.files.length > 0) {
      if (filterQuery.trim()) {
        const q = filterQuery.trim();
        const matchesInSubfolder = currentTier2.files.filter((f) => smartMatch(f, q));
        // If the selected subfolder contains matching files, prioritize them; otherwise show subfolder's files!
        rawFiles = matchesInSubfolder.length > 0 ? matchesInSubfolder.slice(0, 6) : currentTier2.files.slice(0, 6);
      } else {
        rawFiles = currentTier2.files.slice(0, 6);
      }
// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
    } else if (filterQuery.trim() && searchResults && searchResults.length > 0) {
      rawFiles = searchResults.slice(0, 6);
    }
    const filesCount = rawFiles.length;
    const t3Nodes = rawFiles.map((file, fIdx) => {
      const fileY = (fIdx - (filesCount - 1) / 2) * 30;
      return {
        id: `t3-${file.path}`,
        title: file.title,
        path: file.path,
        color: currentTier1.color,
        room: currentTier1.id,
        x: 270,
        y: fileY,
        w: 220,
        h: 24
      };
    });

    // 4. Edges across all 3 tiers
    const edges: Array<{
      id: string;
      fromId: string;
      toId: string;
      d: string;
      color: string;
      tier: number;
    }> = [];

    // Edges from Root Hub (Col 0) to Tier 1 Folders (Col 1)
    const rx = rootHub.x + rootHub.w; // -420 + 185 = -235
    const ry = rootHub.y + rootHub.h / 2; // 0
    t1Nodes.forEach((t1) => {
      const x2 = t1.x; // -200
      const y2 = t1.y + t1.h / 2;
      const midX = (rx + x2) / 2;
      edges.push({
        id: `edge-root-${t1.id}`,
        fromId: rootHub.id,
        toId: t1.id,
        d: `M ${rx} ${ry} C ${midX} ${ry}, ${midX} ${y2}, ${x2} ${y2}`,
        color: t1.isActive ? t1.color : 'rgba(255, 255, 255, 0.16)',
        tier: 1
      });
    });

    // Edges from Active Tier 1 Folder (Col 1) to Tier 2 Subfolders (Col 2)
    const activeT1Node = t1Nodes.find((n) => n.isActive);
    if (activeT1Node) {
      const t1x = activeT1Node.x + activeT1Node.w; // -200 + 175 = -25
      const t1y = activeT1Node.y + activeT1Node.h / 2;
      t2Nodes.forEach((t2) => {
        const x2 = t2.x; // 35
        const y2 = t2.y + t2.h / 2;
        const midX = (t1x + x2) / 2;
        edges.push({
          id: `edge-t1-t2-${t2.id}`,
          fromId: activeT1Node.id,
          toId: t2.id,
          d: `M ${t1x} ${t1y} C ${midX} ${t1y}, ${midX} ${y2}, ${x2} ${y2}`,
          color: t2.isActive ? t2.color : 'rgba(255, 255, 255, 0.18)',
          tier: 2
        });
      });
    }

    // Edges from Active Tier 2 Subfolder (Col 2) to Tier 3 Files (Col 3)
    const activeT2Node = t2Nodes.find((n) => n.isActive);
    if (activeT2Node) {
      const t2x = activeT2Node.x + activeT2Node.w; // 35 + 180 = 215
      const t2y = activeT2Node.y + activeT2Node.h / 2;
      t3Nodes.forEach((t3) => {
        const x2 = t3.x; // 270
        const y2 = t3.y + t3.h / 2;
        const midX = (t2x + x2) / 2;
        edges.push({
          id: `edge-t2-t3-${t3.id}`,
          fromId: activeT2Node.id,
          toId: t3.id,
          d: `M ${t2x} ${t2y} C ${midX} ${t2y}, ${midX} ${y2}, ${x2} ${y2}`,
          color: t3.color,
          tier: 3
        });
      });
    }

    return { tier1Nodes: t1Nodes, tier2Nodes: t2Nodes, tier3Nodes: t3Nodes, allEdges: edges };
  }, [hierarchy, currentTier1, currentTier2, rootHub]);

  // Determine active path for dynamic routing breadcrumb & line animation
  const activePath = useMemo(() => {
    if (!hoveredNodeId && !selectedDocPath) return null;

    if (hoveredNodeId === rootHub.id) {
      return { isRoot: true, t1: null, t2: null, t3: null, label: rootHub.title, color: '#38bdf8', activeEdgeIds: new Set<string>() };
    }

    // Check hovered file (Tier 3) or currently selected file
    const hoveredT3 = tier3Nodes.find((n) => n.id === hoveredNodeId || n.path === selectedDocPath);
    if (hoveredT3) {
      const activeT1Node = tier1Nodes.find((n) => n.isActive);
      const activeT2Node = tier2Nodes.find((n) => n.isActive);
      const edgeIds = new Set<string>();
      if (activeT1Node) edgeIds.add(`edge-root-${activeT1Node.id}`);
      if (activeT2Node) edgeIds.add(`edge-t1-t2-${activeT2Node.id}`);
      edgeIds.add(`edge-t2-t3-${hoveredT3.id}`);

      return {
        isRoot: false,
        t1: currentTier1.label,
        t2: currentTier2?.name ?? '',
        t3: hoveredT3.title,
        color: currentTier1.color,
        activeEdgeIds: edgeIds
      };
    }

    // Check hovered subfolder (Tier 2)
    const hoveredT2 = tier2Nodes.find((n) => n.id === hoveredNodeId);
    if (hoveredT2) {
      const activeT1Node = tier1Nodes.find((n) => n.isActive);
      const edgeIds = new Set<string>();
      if (activeT1Node) edgeIds.add(`edge-root-${activeT1Node.id}`);
      edgeIds.add(`edge-t1-t2-${hoveredT2.id}`);

      return {
        isRoot: false,
        t1: currentTier1.label,
        t2: hoveredT2.subName,
        t3: null,
        color: currentTier1.color,
        activeEdgeIds: edgeIds
      };
    }

    // Check hovered root folder (Tier 1)
    const hoveredT1 = tier1Nodes.find((n) => n.id === hoveredNodeId);
    if (hoveredT1) {
      const edgeIds = new Set<string>();
      edgeIds.add(`edge-root-${hoveredT1.id}`);

      return {
        isRoot: false,
        t1: hoveredT1.label,
        t2: null,
        t3: null,
        color: hoveredT1.color,
        activeEdgeIds: edgeIds
      };
    }

    return null;
  }, [hoveredNodeId, selectedDocPath, rootHub, tier1Nodes, tier2Nodes, tier3Nodes, currentTier1, currentTier2]);

  // Mouse drag & zoom handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.nodrag')) return;
    setIsDragging(true);
    lastMousePos.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - lastMousePos.current.x;
    const dy = e.clientY - lastMousePos.current.y;
    lastMousePos.current = { x: e.clientX, y: e.clientY };
    setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    setZoom((prev) => Math.min(Math.max(prev * factor, 0.45), 2.2));
  };
  const fitView = useCallback(() => {
    if (!containerRef.current) return;
    const w = containerRef.current.clientWidth;
    const contentW = 970;
    const autoZoom = Math.min(1.0, Math.max(0.32, (w - 32) / contentW));
    const centerX = 35;
    setZoom(autoZoom);
    setPan({ x: -centerX * autoZoom, y: 0 });
  }, []);

  const resetView = () => fitView();

  const [containerWidth, setContainerWidth] = useState<number>(800);
  const prevWidthRef = useRef<number>(containerWidth);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // When container width changes (e.g. user drags sidebar wider), auto-refit!
  useEffect(() => {
    if (Math.abs(containerWidth - prevWidthRef.current) > 30) {
      prevWidthRef.current = containerWidth;
      fitView();
    }
  }, [containerWidth, fitView]);

  useEffect(() => {
    if (resetTrigger > 0) {
      fitView();
    }
  }, [resetTrigger, fitView]);
  const isCompact = containerWidth < 540;
  // Filtered files in drawer modal
  const filteredDrawerFiles = useMemo(() => {
    if (!drawerSubfolder) return [];
    if (!drawerSearch.trim()) return drawerSubfolder.files;
    const q = drawerSearch.toLowerCase();
    return drawerSubfolder.files.filter((f) => f.title.toLowerCase().includes(q) || f.path.toLowerCase().includes(q));
  }, [drawerSubfolder, drawerSearch]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full flex flex-col bg-[#050811] overflow-hidden select-none"
      style={{
        backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px)',
        backgroundSize: '16px 16px'
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onWheel={handleWheel}
    >

      {/* Bottom Status Strip: 3-Tier Dynamic Cognitive Traversal Breadcrumb */}
      <div className="absolute bottom-3 left-4 right-4 z-20 pointer-events-none flex justify-center">
        <div
          className={`max-w-[820px] w-full flex items-center justify-between gap-2 px-3.5 py-1.5 rounded-lg border font-mono text-[11px] backdrop-blur-md transition-all duration-200 shadow-2xl ${
            activePath
              ? 'bg-slate-900/95 border-sky-400/60 text-sky-300 shadow-sky-950/50'
              : 'bg-slate-950/85 border-white/10 text-slate-400'
          }`}
        >
          <div className="flex items-center gap-1.5 truncate">
            <Compass className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="font-bold text-sky-400 shrink-0">AGENT ROUTE:</span>
            {activePath?.t3 ? (
              <span className="truncate">
                <strong className="text-white">{rootHub.title}</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <strong className="text-amber-300">{activePath.t1}</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <strong className="text-purple-300">{activePath.t2}/</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <span className="text-emerald-400 font-semibold">{activePath.t3}</span>
              </span>
            ) : activePath?.t2 ? (
              <span className="truncate">
                <strong className="text-white">{rootHub.title}</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <strong className="text-amber-300">{activePath.t1}</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <strong className="text-purple-300">{activePath.t2}/</strong>
              </span>
            ) : activePath?.t1 ? (
              <span className="truncate">
                <strong className="text-white">{rootHub.title}</strong>
                <span className="text-slate-500 mx-1">──▶</span>
                <strong className="text-amber-300">{activePath.t1}</strong>
              </span>
            ) : (
              <span className="text-slate-500 truncate">{t('Rê chuột vào một thư mục con hoặc tệp để kích hoạt vệt định tuyến 3 tầng...')}</span>
            )}
          </div>
          {!isCompact && (
            <span className="text-[9px] text-slate-500 uppercase shrink-0 font-semibold">{tn(catalog.length, '{n} ghi chú', '{n} note', '{n} notes', { n: catalog.length.toLocaleString('vi-VN') })}</span>
          )}
        </div>
      </div>

      {/* MODE 1: DESKTOP 3-TIER PROGRESSIVE EXPANSION DAG (Shared Centered Coordinate Frame) */}
      {mode === 'desktop' ? (
        <div
          className="absolute inset-0 w-full h-full pointer-events-none cursor-grab active:cursor-grabbing"
          style={{
            left: '50%',
            top: '50%',
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0'
          }}
        >
          {/* SVG Connector Edges Layer (CometEdge & Base Wires) */}
          <svg className="absolute overflow-visible pointer-events-none" style={{ left: 0, top: 0 }}>
            {allEdges.map((edge) => {
              const isEdgeLit = Boolean(activePath && activePath.activeEdgeIds && activePath.activeEdgeIds.has(edge.id));
              const edgeColor = isEdgeLit && activePath?.color ? activePath.color : edge.color;

              return (
                <g key={edge.id}>
                  {/* Base Circuit Wire - clean, quiet and non-glowing when idle */}
                  <path
                    d={edge.d}
                    fill="none"
                    stroke={isEdgeLit ? edgeColor : 'rgba(255, 255, 255, 0.16)'}
                    strokeWidth={isEdgeLit ? 1.6 : 1.0}
                    strokeOpacity={isEdgeLit ? 1.0 : 0.4}
                    className="transition-colors duration-150"
                  />

                  {/* CometPath: Laser Star Pulse riding end-to-end */}
                  {isEdgeLit && (
                    <CometPath d={edge.d} mode="strong" accent={edgeColor} />
                  )}
                </g>
              );
            })}
          </svg>

          {/* HTML Nodes Layer (Bento Cards with Radar & Working Rings) */}
          <div className="absolute pointer-events-auto" style={{ left: 0, top: 0 }}>
            {/* COLUMN 0: Root Hub Node (00-guide-index.md) */}
            <div
              className={`absolute flex items-center gap-2.5 px-3 py-2 rounded-md border transition-all duration-150 cursor-pointer ${
                hoveredNodeId === rootHub.id
                  ? 'bg-slate-900 border-sky-400 shadow-lg shadow-sky-950/60 ring-1 ring-sky-400'
                  : 'bg-slate-950/95 border-sky-500/50 hover:border-sky-400 shadow-md'
              } ${styles.flowWorking}`}
              style={{
                left: `${rootHub.x}px`,
                top: `${rootHub.y}px`,
                width: `${rootHub.w}px`,
                height: `${rootHub.h}px`
              }}
              onMouseEnter={() => setHoveredNodeId(rootHub.id)}
              onMouseLeave={() => setHoveredNodeId(null)}
              onClick={() => { if (!ownVault) onSelectDoc({ id: 'root', title: rootHub.title, path: rootHub.path, room: 'knowledge', snippet: rootHub.snippet }); }}
            >
              <span className="text-base">{rootHub.icon}</span>
              <div className="flex flex-col min-w-0">
                <span className="font-mono text-[11px] font-bold text-sky-300 truncate">{rootHub.title}</span>
                <span className="font-mono text-[8px] font-semibold text-slate-400 uppercase tracking-wider">{rootHub.subtitle}</span>
              </div>
            </div>

            {/* COLUMN 1: 6 Tier 1 Root Folders */}
            {tier1Nodes.map((rf) => {
              const isHovered = hoveredNodeId === rf.id;
              const isSelected = rf.isActive;

              return (
                <div
                  key={rf.id}
                  className={`absolute flex items-center justify-between px-3 py-1.5 rounded-md border transition-all duration-150 cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 shadow-xl ring-1'
                      : isHovered
                      ? 'bg-slate-900/90 border-white/30 text-white'
                      : 'bg-slate-950/85 hover:bg-slate-900/80 shadow-md'
                  }`}
                  style={{
                    left: `${rf.x}px`,
                    top: `${rf.y}px`,
                    width: `${rf.w}px`,
                    height: `${rf.h}px`,
                    borderColor: isSelected || isHovered ? rf.color : 'rgba(255,255,255,0.10)',
                    boxShadow: isSelected ? `0 0 16px ${rf.color}35` : undefined
                  }}
                  onMouseEnter={() => setHoveredNodeId(rf.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  onClick={() => {
                    // routing-override: skipped — user approved direct redesign build in current session
                    // plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
                    setActiveTier1(rf.tier1Id);
                    const folder = hierarchy.find((f) => f.id === rf.tier1Id);
                    if (folder && folder.subfolders.length > 0) {
                      let targetSub = folder.subfolders[0].name;
                      if (filterQuery.trim()) {
                        const q = filterQuery.trim();
                        const match = folder.subfolders.find((sub) =>
                          sub.files.some((f) => smartMatch(f, q)) || sub.name.toLowerCase().includes(q.toLowerCase())
                        );
                        if (match) targetSub = match.name;
                      }
                      setActiveTier2(targetSub);
                    }
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm">{rf.icon}</span>
                    <div className="flex flex-col min-w-0">
                      <span className="font-mono text-[11px] font-bold text-slate-200 truncate">{rf.label}</span>
                      <span className="font-mono text-[8px] text-slate-400">{tn(rf.subfolderCount, '{n} nhóm con', '{n} subgroup', '{n} subgroups')}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className="font-mono text-[9px] font-semibold px-1.5 py-0.5 rounded shrink-0 border"
                      style={{
                        backgroundColor: `${rf.color}20`,
                        color: rf.color,
                        borderColor: `${rf.color}40`
                      }}
                    >
                      {rf.totalCount.toLocaleString()}
                    </span>
                    <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isSelected ? 'rotate-90 text-white' : 'text-slate-500'}`} />
                  </div>
                </div>
              );
            })}

            {/* COLUMN 2: Tier 2 Subfolders (Belonging to Active Tier 1 Folder) */}
            {tier2Nodes.map((sub) => {
              const isHovered = hoveredNodeId === sub.id;
              const isSelected = sub.isActive;

              return (
                <div
                  key={sub.id}
                  className={`absolute flex items-center justify-between px-2.5 py-1.5 rounded-md border transition-all duration-150 cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 shadow-lg ring-1'
                      : isHovered
                      ? 'bg-slate-900/90 border-white/30 text-white'
                      : 'bg-slate-950/80 hover:bg-slate-900/70 border-white/10 text-slate-300'
                  }`}
                  style={{
                    left: `${sub.x}px`,
                    top: `${sub.y}px`,
                    width: `${sub.w}px`,
                    height: `${sub.h}px`,
                    borderColor: isSelected || isHovered ? sub.color : undefined
                  }}
                  onMouseEnter={() => setHoveredNodeId(sub.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  onClick={() => setActiveTier2(sub.subName)}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono text-[10px] font-semibold truncate text-slate-200">{sub.subName}/</span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDrawerSubfolder(sub.subfolderData);
                      }}
                      className="font-mono text-[8.5px] px-1 py-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      title={t('Xem toàn bộ file trong nhóm này')}
                    >
                      {sub.fileCount} ➔
                    </button>
                    <ChevronRight className={`w-3 h-3 transition-transform ${isSelected ? 'rotate-90 text-white' : 'text-slate-500'}`} />
                  </div>
                </div>
              );
            })}

            {/* COLUMN 3: Tier 3 Leaf Files (Belonging to Active Tier 2 Subfolder) */}
            {tier3Nodes.map((fl) => {
              const isHovered = hoveredNodeId === fl.id;
              const isSelected = selectedDocPath === fl.path;

              return (
                <div
                  key={fl.id}
                  className={`absolute flex items-center justify-between px-2.5 py-1 rounded border transition-all duration-150 cursor-pointer ${
                    isSelected
                      ? `bg-slate-900 shadow-lg ring-1 ${styles.flowRadar}`
                      : isHovered
                      ? 'bg-slate-900 border-white/30 text-white'
                      : 'bg-slate-950/80 border-white/5 text-slate-300 hover:border-white/25'
                  }`}
                  style={{
                    left: `${fl.x}px`,
                    top: `${fl.y}px`,
                    width: `${fl.w}px`,
                    height: `${fl.h}px`,
                    borderColor: isSelected || isHovered ? fl.color : undefined
                  }}
                  onMouseEnter={() => setHoveredNodeId(fl.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  onClick={() => onSelectDoc({ id: fl.id, title: fl.title, path: fl.path, room: fl.room })}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileText className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="font-mono text-[9.5px] truncate">{fl.title}</span>
                  </div>
                  <ChevronRight className="w-3 h-3 text-slate-500 shrink-0 opacity-60" />
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* MODE 2: MOBILE 3-TIER ACCORDION PIPELINE */
        <div className="relative w-full h-full flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-[380px] max-w-full h-[96%] bg-[#020617] border-2 border-slate-800 rounded-[28px] shadow-2xl p-4 flex flex-col overflow-y-auto relative">
            <div className="w-28 h-4 bg-slate-900 rounded-b-xl mx-auto -mt-4 mb-3 shrink-0" />

            {/* Core Root in Mobile */}
            <div
              className={`p-3 rounded-lg border bg-sky-950/20 border-sky-400/50 cursor-pointer mb-3 transition-colors ${styles.flowWorking}`}
              onClick={() => { if (!ownVault) onSelectDoc({ id: 'root', title: rootHub.title, path: rootHub.path, room: 'knowledge', snippet: rootHub.snippet }); }}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[9px] font-bold text-sky-400">{t('TÂM ĐIỂM NHẬN THỨC')}</span>
                <span className="font-mono text-[8px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/30">
                  STAGE 0
                </span>
              </div>
              <div className="font-mono text-xs font-bold text-white mt-1 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-sky-400" />
                {rootHub.title}
              </div>
              <div className="font-mono text-[9px] text-slate-400 mt-0.5">{ownVault ? tn(catalog.length, '{n} ghi chú', '{n} note', '{n} notes') : t('Ánh xạ 160.145 drawers & 6 phân khu')}</div>
            </div>

            {/* Vertical Flow Spine & 3-Tier Accordion */}
            <div className="flex flex-col gap-3 relative pb-4">
              {hierarchy.map((zone) => {
                const isZoneOpen = activeTier1 === zone.id;

                return (
                  <div key={zone.id} className="relative flex gap-3">
                    <div className="flex flex-col items-center pt-2">
                      <div
                        className="w-5 h-5 rounded-full border-2 flex items-center justify-center text-[10px] shrink-0 z-10"
                        style={{
                          backgroundColor: `${zone.color}25`,
                          borderColor: zone.color
                        }}
                      >
                        {zone.icon}
                      </div>
                      <div className="w-0.5 flex-1 border-l border-dashed border-slate-700 my-1" />
                    </div>

                    <div
                      className="flex-1 p-2.5 rounded-lg border bg-slate-950/80 hover:bg-slate-900 transition-colors"
                      style={{ borderLeft: `3px solid ${zone.color}`, borderColor: 'rgba(255,255,255,0.08)' }}
                    >
                      <div
                        className="flex items-center justify-between cursor-pointer"
                        onClick={() => {
                          setActiveTier1(isZoneOpen ? '' : zone.id);
                          if (zone.subfolders.length > 0) setActiveTier2(zone.subfolders[0].name);
                        }}
                      >
                        <span className="font-mono text-xs font-bold text-slate-100">{zone.label}</span>
                        <span
                          className="font-mono text-[8.5px] font-semibold px-1.5 py-0.5 rounded border"
                          style={{
                            backgroundColor: `${zone.color}15`,
                            color: zone.color,
                            borderColor: `${zone.color}35`
                          }}
                        >
                          {zone.totalCount.toLocaleString()} FILES
                        </span>
                      </div>

                      {/* Tier 2 Subfolders inside Mobile Accordion */}
                      {isZoneOpen && (
                        <div className="flex flex-col gap-2 mt-3 pl-2 border-l border-white/10 animate-in fade-in duration-150">
                          {zone.subfolders.slice(0, 5).map((sub) => {
                            const isSubOpen = activeTier2 === sub.name;

                            return (
                              <div key={sub.name} className="flex flex-col gap-1">
                                <div
                                  className="flex items-center justify-between p-1.5 rounded bg-white/[0.03] hover:bg-white/[0.08] cursor-pointer"
                                  onClick={() => setActiveTier2(isSubOpen ? '' : sub.name)}
                                >
                                  <span className="font-mono text-[10.5px] font-semibold text-slate-200">📁 {sub.name}/</span>
                                  <span className="font-mono text-[9px] text-slate-400">{sub.fileCount} file</span>
                                </div>

                                {/* Tier 3 Files inside Subfolder */}
                                {isSubOpen && (
                                  <div className="flex flex-col gap-1 pl-3 mt-1">
                                    {sub.files.slice(0, 4).map((file) => (
                                      <div
                                        key={file.path}
                                        className="flex items-center justify-between p-1 rounded bg-black/40 hover:bg-sky-500/10 cursor-pointer text-slate-300 hover:text-white"
                                        onClick={() => onSelectDoc({ id: file.path, title: file.title, path: file.path, room: zone.id })}
                                      >
                                        <span className="font-mono text-[9.5px] truncate">📄 {file.title}</span>
                                        <span className="font-mono text-[8.5px] text-sky-400 ml-1">{t('Đọc ➔')}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Flyout Drawer Modal: Full File List for any Subfolder */}
      {drawerSubfolder && (
        <div className="absolute inset-0 z-40 bg-black/75 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-150 nodrag">
          <div className="w-[580px] max-w-full h-[520px] max-h-full bg-slate-950 border border-white/15 rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-slate-900/50">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="font-mono text-xs font-bold text-white flex items-center gap-1.5">
                    {drawerSubfolder.name}/
                    <span className="text-[10px] font-normal text-slate-400">({filteredDrawerFiles.length} / {drawerSubfolder.fileCount} files)</span>
                  </h3>
                  <span className="text-[10px] text-slate-400 font-mono">{t('Nhóm thư mục con thuộc MemoryGrid Vault')}</span>
                </div>
              </div>

              <button
                onClick={() => setDrawerSubfolder(null)}
                className="text-slate-400 hover:text-white p-1 rounded hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-white/5 bg-slate-900/30">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  placeholder={tn(drawerSubfolder.fileCount, 'Tìm nhanh trong {n} tệp...', 'Quick search in {n} file...', 'Quick search in {n} files...')}
                  value={drawerSearch}
                  onChange={(e) => setDrawerSearch(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-md pl-8 pr-3 py-1.5 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  autoFocus
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-1">
              {filteredDrawerFiles.length === 0 ? (
                <div className="text-center py-12 text-slate-500 font-mono text-xs">
                  {t('Không tìm thấy tệp tin nào khớp với từ khóa.')}
                </div>
              ) : (
                filteredDrawerFiles.map((file) => (
                  <div
                    key={file.path}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-sky-500/10 border border-transparent hover:border-sky-500/30 cursor-pointer group transition-colors"
                    onClick={() => {
                      onSelectDoc({ id: file.path, title: file.title, path: file.path, room: activeTier1 });
                      setDrawerSubfolder(null);
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-300 shrink-0" />
                      <span className="font-mono text-xs text-slate-200 group-hover:text-white truncate">{file.title}</span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 group-hover:text-sky-400 shrink-0 ml-2">{t('Đọc ➔')}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
