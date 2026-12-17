/**
 * The block editor. It shows the spec as Scratch-like blocks and turns every finished gesture
 * (drop, field edit, delete) into edit operations on the spec text. After each change the
 * workspace is rebuilt from the text, which stays the only state.
 */
import type { Analysis } from "@prompti/core";
import * as Blockly from "blockly/core";
import * as En from "blockly/msg/en";
import { useEffect, useRef } from "react";
import type { Session } from "../lib/session";
import { offsetOf } from "../lib/tree";
import { COLOURS, dropdownOptions, registerBlocks, shadeComponents } from "./definitions";
import { componentOptions, diagnosticsByBlock, keywordLabels, modelFromDocument, referenceOptions } from "./model";
import type { Layout } from "./state";
import { toolbox, workspaceState } from "./state";
import { syncModel } from "./sync";
import { readModel } from "./workspace";

Blockly.setLocale(En as unknown as Record<string, string>);

interface Props {
  readonly session: Session;
  readonly analysis: Analysis;
  readonly layout: Layout;
  /** Block to select and scroll to (a node id such as `component:Backend.restapi`). */
  readonly focus: string | undefined;
  readonly onSelect: (id: string | undefined) => void;
}

const theme = Blockly.Theme.defineTheme("prompti", {
  name: "prompti",
  base: Blockly.Themes.Classic,
  componentStyles: {
    workspaceBackgroundColour: "#f6f7f9",
    toolboxBackgroundColour: "#ffffff",
    flyoutBackgroundColour: "#eef1f5",
    flyoutOpacity: 1,
    scrollbarColour: "#c9ced8",
  },
  fontStyle: { family: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", size: 12 },
});

export function BlockEditor({ session, analysis, layout, focus, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ws = useRef<Blockly.WorkspaceSvg>(undefined);
  const rendering = useRef(false);
  const latest = useRef({ analysis, layout });
  latest.current = { analysis, layout };
  const pendingSync = useRef<number>(undefined);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // create the workspace once
  useEffect(() => {
    registerBlocks();
    const div = host.current;
    if (div === null) return;
    const workspace = Blockly.inject(div, {
      renderer: "zelos",
      // icons and cursors ship with the app (copied from blockly/media), nothing is loaded from the internet
      media: "/blockly-media/",
      theme,
      toolbox: toolbox(keywordLabels(analysis.document, analysis), COLOURS),
      trashcan: true,
      maxTrashcanContents: 0,
      sounds: false,
      zoom: { controls: true, wheel: true, startScale: 0.8, maxScale: 2, minScale: 0.3, scaleSpeed: 1.15 },
      move: { scrollbars: true, drag: true, wheel: false },
      grid: { spacing: 24, length: 2, colour: "#e1e5ec", snap: false },
    });
    workspace.MAX_UNDO = 0;
    ws.current = workspace;

    // An unexpected failure must not leave the canvas out of step with the file: report it and
    // draw the blocks from the file again, so the editor stays usable.
    const recover = (e: unknown) => {
      session.notify(`The change could not be applied: ${e instanceof Error ? e.message : String(e)}`);
      render(workspace, session.state.analysis ?? latest.current.analysis, latest.current.layout);
    };

    const sync = () => {
      try {
        syncNow();
      } catch (e) {
        recover(e);
      }
    };

    const syncNow = () => {
      pendingSync.current = undefined;
      if (workspace.isDragging()) return;
      const { analysis: current, layout: currentLayout } = latest.current;
      const model = readModel(workspace, current.document.tasks.length === 0);
      // remember where the top-level blocks are; new ones keep the place they were dropped at
      const positions: Record<string, { x: number; y: number }> = { ...currentLayout };
      const dropped: { type: string; p: { x: number; y: number } }[] = [];
      const before = new Set(modelFromDocument(current.document).nodes.map((n) => n.id));
      let moved = false;
      for (const block of workspace.getTopBlocks(false)) {
        const origin = (JSON.parse(block.data || "{}") as { origin?: string | null }).origin;
        const xy = block.getRelativeToSurfaceXY();
        const p = { x: Math.round(xy.x), y: Math.round(xy.y) };
        if (!origin) {
          dropped.push({ type: block.type, p });
          continue;
        }
        const old = positions[origin];
        if (!old || old.x !== p.x || old.y !== p.y) {
          positions[origin] = p;
          moved = true;
        }
      }
      void session
        .edit((source) => {
          const result = syncModel(source, model);
          for (const [from, to] of result.renamed) {
            const p = positions[from];
            if (p) {
              positions[to] = p;
              delete positions[from];
              moved = true;
            }
          }
          if (result.messages.length > 0) queueMicrotask(() => session.notify(result.messages.join(" ")));
          return result.source;
        })
        .then(async () => {
          const after = session.state.analysis;
          if (after && dropped.length > 0) {
            const types: Record<string, string> = { task: "pl_task", existing: "pl_existing", relation: "pl_relation", component: "pl_component", settings: "pl_keyword" };
            for (const n of modelFromDocument(after.document).nodes) {
              if (before.has(n.id)) continue;
              const i = dropped.findIndex((d) => d.type === types[n.kind]);
              if (i < 0) continue;
              positions[n.id] = (dropped.splice(i, 1)[0] as { p: { x: number; y: number } }).p;
              moved = true;
            }
          }
          if (moved) await session.saveLayout(positions);
          // put back blocks that cannot live where they were dropped
          render(workspace, session.state.analysis ?? latest.current.analysis, positions);
        })
        .catch(recover);
    };

    const schedule = () => {
      if (pendingSync.current !== undefined) window.clearTimeout(pendingSync.current);
      pendingSync.current = window.setTimeout(sync, 30);
    };

    workspace.addChangeListener((e: Blockly.Events.Abstract) => {
      if (rendering.current) return;
      if (e.type === Blockly.Events.SELECTED) {
        const id = (e as Blockly.Events.Selected).newElementId;
        const block = id ? workspace.getBlockById(id) : null;
        const origin = block ? (JSON.parse(block.data || "{}") as { origin?: unknown }).origin : undefined;
        onSelectRef.current(typeof origin === "string" ? origin : undefined);
        return;
      }
      if (e.type === Blockly.Events.BLOCK_DRAG) {
        if (!(e as Blockly.Events.BlockDrag).isStart) schedule();
        return;
      }
      if (e.isUiEvent || e.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE) return;
      if (
        e.type === Blockly.Events.BLOCK_CHANGE ||
        e.type === Blockly.Events.BLOCK_DELETE ||
        e.type === Blockly.Events.BLOCK_CREATE ||
        e.type === Blockly.Events.BLOCK_MOVE
      ) {
        schedule();
      }
    });

    const resize = new ResizeObserver(() => Blockly.svgResize(workspace));
    resize.observe(div);
    return () => {
      resize.disconnect();
      if (pendingSync.current !== undefined) window.clearTimeout(pendingSync.current);
      workspace.dispose();
      ws.current = undefined;
    };
    // the workspace lives as long as the component; later changes arrive through `latest`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  function render(workspace: Blockly.WorkspaceSvg, current: Analysis, positions: Layout) {
    if (workspace.isDragging() || Blockly.WidgetDiv.isVisible() || Blockly.DropDownDiv.isVisible()) {
      window.setTimeout(() => render(workspace, latest.current.analysis, latest.current.layout), 250);
      return;
    }
    rendering.current = true;
    Blockly.Events.disable();
    try {
      const model = modelFromDocument(current.document, current);
      dropdownOptions.references = referenceOptions(model);
      dropdownOptions.components = componentOptions(model);
      const scale = workspace.scale;
      const { scrollX, scrollY } = workspace;
      const selected = Blockly.getSelected()?.id;
      workspace.updateToolbox(toolbox(keywordLabels(current.document, current), COLOURS));
      Blockly.serialization.workspaces.load(workspaceState(model, positions), workspace, { recordUndo: false });
      const source = current.document.source;
      const warnings = diagnosticsByBlock(model, current.diagnostics, (d) =>
        d.span?.start ?? (d.pos ? offsetOf(source, d.pos.line, d.pos.col) : -1),
      );
      for (const [id, messages] of warnings) workspace.getBlockById(id)?.setWarningText(messages.join("\n"));
      shadeComponents(workspace);
      workspace.setScale(scale);
      workspace.scroll(scrollX, scrollY);
      if (selected) workspace.getBlockById(selected)?.select();
    } finally {
      Blockly.Events.enable();
      rendering.current = false;
    }
  }

  // rebuild the blocks whenever the text changes
  useEffect(() => {
    if (ws.current) render(ws.current, analysis, layout);
    // render reads the latest values itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis]);

  // select and show a block chosen elsewhere (outline, problems)
  useEffect(() => {
    const workspace = ws.current;
    if (!workspace || !focus) return;
    // a selection made in the workspace itself needs no scrolling
    if (Blockly.getSelected()?.id === focus) return;
    const block = workspace.getBlockById(focus);
    if (block) {
      block.select();
      workspace.centerOnBlock(block.id);
    }
  }, [focus]);

  return <div className="blocks" ref={host} />;
}
