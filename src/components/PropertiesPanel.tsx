import { useId } from 'react';
import type { LayoutSpec, RGBA, SceneNode } from '../types';
import { isContainer } from '../types';
import type { AlignOp } from '../scene/align';
import { hexToRgb, rgbToHex } from '../color';

interface Props {
  node: SceneNode | null;
  selectionCount: number;
  onChange: (patch: Partial<SceneNode>) => void;
  /** Containers resize through the constraint-aware path (task 5.4). */
  onResizeContainer: (w: number, h: number) => void;
  onAlign: (op: AlignOp) => void;
  onGroup: () => void;
  onUngroup: () => void;
}

function NumberField({
  label,
  value,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        step={step}
        value={Math.round(value * 100) / 100}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      />
    </div>
  );
}

function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </div>
  );
}

function ColorField({
  label,
  rgba,
  onChange,
}: {
  label: string;
  rgba: RGBA;
  onChange: (v: RGBA) => void;
}) {
  const colorId = useId();
  const opacityId = useId();
  const hex = rgbToHex([rgba[0], rgba[1], rgba[2]]);
  return (
    <fieldset className="field-block">
      <legend>{label}</legend>
      <div className="field">
        <label htmlFor={colorId}>color</label>
        <input
          id={colorId}
          type="color"
          value={hex}
          onChange={(e) => {
            const [r, g, b] = hexToRgb(e.target.value);
            onChange([r, g, b, rgba[3]]);
          }}
        />
      </div>
      <div className="field">
        <label htmlFor={opacityId}>opacity</label>
        <input
          id={opacityId}
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={rgba[3]}
          aria-valuetext={`${Math.round(rgba[3] * 100)} percent`}
          onChange={(e) => onChange([rgba[0], rgba[1], rgba[2], parseFloat(e.target.value)])}
        />
      </div>
    </fieldset>
  );
}

const ALIGN_OPS: Array<[AlignOp, string, string]> = [
  ['left', '⫷', 'Align left'],
  ['center-h', '⊜', 'Align horizontal centers'],
  ['right', '⫸', 'Align right'],
  ['top', '⤒', 'Align top'],
  ['center-v', '⊝', 'Align vertical centers'],
  ['bottom', '⤓', 'Align bottom'],
  ['distribute-h', '↔', 'Distribute horizontally'],
  ['distribute-v', '↕', 'Distribute vertically'],
];

export function PropertiesPanel({ node, selectionCount, onChange, onResizeContainer, onAlign, onGroup, onUngroup }: Props) {
  const nameId = useId();
  const textId = useId();

  const isText = node?.type === 'text';
  const isPath = node?.type === 'path';
  const container = node ? isContainer(node.type) : false;
  const hasBox = node ? node.type === 'rect' || container : false;
  const layout: LayoutSpec = node?.layout ?? { mode: 'free' };

  const patchLayout = (patch: Partial<LayoutSpec>) => onChange({ layout: { ...layout, ...patch } });

  return (
    <section className="panel" aria-labelledby="props-heading">
      <div className="panel-head">
        <span className="tick" aria-hidden="true" />
        <h2 id="props-heading">Properties</h2>
      </div>

      {selectionCount > 1 ? (
        <div className="props">
          <p className="empty" style={{ padding: 0 }}>
            {selectionCount} layers selected
          </p>
          <fieldset className="field-block">
            <legend>Align &amp; distribute</legend>
            <div className="align-grid" role="group" aria-label="Alignment commands">
              {ALIGN_OPS.map(([op, glyph, label]) => (
                <button key={op} type="button" aria-label={label} title={label} onClick={() => onAlign(op)}>
                  <span aria-hidden="true">{glyph}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="field-row">
            <button type="button" onClick={onGroup}>
              Group ⌘G
            </button>
            <button type="button" onClick={onUngroup}>
              Ungroup ⇧⌘G
            </button>
          </div>
        </div>
      ) : !node ? (
        <p className="empty">Select a layer to edit its parameters.</p>
      ) : (
        <div className="props">
          <div className="field">
            <label htmlFor={nameId}>name</label>
            <input id={nameId} type="text" value={node.name} onChange={(e) => onChange({ name: e.target.value })} />
          </div>

          {isText && (
            <>
              <div className="field">
                <label htmlFor={textId}>text</label>
                <textarea
                  id={textId}
                  rows={2}
                  value={node.text ?? ''}
                  onChange={(e) => onChange({ text: e.target.value, w: (e.target.value.length * (node.fontSize ?? 24)) * 0.55 })}
                />
              </div>
              <NumberField
                label="font size"
                value={node.fontSize ?? 24}
                onChange={(fontSize) => onChange({ fontSize, h: fontSize * 1.3 })}
              />
            </>
          )}

          <NumberField label="x" value={node.x} onChange={(x) => onChange({ x })} />
          <NumberField label="y" value={node.y} onChange={(y) => onChange({ y })} />

          {!isText && !isPath && (
            <>
              <NumberField
                label="width"
                value={node.w}
                onChange={(w) => (container ? onResizeContainer(w, node.h) : onChange({ w }))}
              />
              {hasBox && (
                <>
                  <NumberField
                    label="height"
                    value={node.h}
                    onChange={(h) => (container ? onResizeContainer(node.w, h) : onChange({ h }))}
                  />
                  <NumberField label="radius" value={node.radius} onChange={(radius) => onChange({ radius })} />
                </>
              )}
            </>
          )}

          {(node.type === 'frame' || node.type === 'section') && (
            <CheckField
              label="clip content"
              checked={node.clipsContent ?? false}
              onChange={(clipsContent) => onChange({ clipsContent })}
            />
          )}

          {container && (
            <fieldset className="field-block">
              <legend>Auto layout</legend>
              <SelectField
                label="mode"
                value={layout.mode}
                options={[
                  ['free', 'Free'],
                  ['stack', 'Stack'],
                  ['grid', 'Grid'],
                ]}
                onChange={(mode) => patchLayout({ mode })}
              />
              {layout.mode === 'stack' && (
                <>
                  <SelectField
                    label="direction"
                    value={layout.direction ?? 'column'}
                    options={[
                      ['column', 'Column'],
                      ['row', 'Row'],
                    ]}
                    onChange={(direction) => patchLayout({ direction })}
                  />
                  <SelectField
                    label="align"
                    value={layout.align ?? 'start'}
                    options={[
                      ['start', 'Start'],
                      ['center', 'Center'],
                      ['end', 'End'],
                      ['stretch', 'Stretch'],
                    ]}
                    onChange={(align) => patchLayout({ align })}
                  />
                  <SelectField
                    label="justify"
                    value={layout.justify ?? 'start'}
                    options={[
                      ['start', 'Start'],
                      ['center', 'Center'],
                      ['end', 'End'],
                      ['space-between', 'Space between'],
                    ]}
                    onChange={(justify) => patchLayout({ justify })}
                  />
                </>
              )}
              {layout.mode === 'grid' && (
                <NumberField label="columns" value={layout.columns ?? 0} onChange={(columns) => patchLayout({ columns: columns || undefined })} />
              )}
              {layout.mode !== 'free' && (
                <>
                  <NumberField label="gap" value={layout.gap ?? 0} onChange={(gap) => patchLayout({ gap })} />
                  <NumberField label="padding" value={layout.padding ?? 0} onChange={(padding) => patchLayout({ padding })} />
                </>
              )}
            </fieldset>
          )}

          {!container && node.parent && (
            <fieldset className="field-block">
              <legend>Constraints</legend>
              <SelectField
                label="horizontal"
                value={node.constraints?.h ?? 'left'}
                options={[
                  ['left', 'Left'],
                  ['center', 'Center'],
                  ['right', 'Right'],
                  ['scale', 'Scale'],
                ]}
                onChange={(h) => onChange({ constraints: { h, v: node.constraints?.v ?? 'top' } })}
              />
              <SelectField
                label="vertical"
                value={node.constraints?.v ?? 'top'}
                options={[
                  ['top', 'Top'],
                  ['center', 'Center'],
                  ['bottom', 'Bottom'],
                  ['scale', 'Scale'],
                ]}
                onChange={(v) => onChange({ constraints: { h: node.constraints?.h ?? 'left', v } })}
              />
            </fieldset>
          )}

          {isPath && node.path && (
            <fieldset className="field-block">
              <legend>Path</legend>
              <SelectField
                label="fill rule"
                value={node.path.fillRule}
                options={[
                  ['nonzero', 'Non-zero'],
                  ['evenodd', 'Even-odd'],
                ]}
                onChange={(fillRule) => onChange({ path: { ...node.path!, fillRule } })}
              />
              <CheckField
                label="raster fallback"
                checked={node.path.raster ?? false}
                onChange={(raster) => onChange({ path: { ...node.path!, raster } })}
              />
              <CheckField label="closed" checked={node.path.closed} onChange={(closed) => onChange({ path: { ...node.path!, closed } })} />
            </fieldset>
          )}

          <ColorField label={isText ? 'Ink' : 'Fill'} rgba={node.fill} onChange={(fill) => onChange({ fill })} />
          {!isText && (
            <>
              <ColorField label="Stroke" rgba={node.stroke} onChange={(stroke) => onChange({ stroke })} />
              <NumberField label="stroke width" value={node.strokeWidth} onChange={(strokeWidth) => onChange({ strokeWidth })} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
