import { Fragment, useState } from 'react';
import type { Character, Scalar } from '../backend/generated';
import { Input, type EditorProps } from './Controls';
import { help } from './help';

const vitals = [
  'currHP',
  'currMP',
  'currStam',
  'currMaxHP',
  'currMaxMP',
  'currMaxStam',
  'maxHP',
  'maxMP',
  'maxStam',
];
const stats = ['vit', 'int', 'end', 'str', 'dex', 'magic', 'faith', 'luck'];
const gear = [
  'leftHand1',
  'arrows',
  'helmet',
  'leftHand2',
  'bolts',
  'chest',
  'rightHand1',
  'ring1',
  'gauntlets',
  'rightHand2',
  'ring2',
  'leggings',
];
const quick = ['quickSlot1', 'quickSlot2', 'quickSlot3', 'quickSlot4', 'quickSlot5'];
const colors = ['hairR', 'hairG', 'hairB'];
const positions = ['world', 'block', 'x', 'y', 'z', 'rot'];
const npcs = ['sageFreke', 'thomas', 'boldwin'];
const states = ['friendly', 'hostile', 'dead'];

export function fieldTab(k: string) {
  if (positions.includes(k)) return 'warp';
  if (k.endsWith('Tendency') || k === 'archSealed' || k.includes('.')) return 'world';
  if (k.endsWith('Slots')) return 'spells';
  if (/^(hair|name|gender|startClass|phantom|clear)/.test(k)) return 'char';
  return 'character';
}
function title(key: string) {
  return key
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())
    .replace('Curr ', 'Current ')
    .replace(/Stam$/, 'Stamina');
}
function stateOf(character: Character, key: string) {
  return (
    states
      .slice()
      .reverse()
      .find((state) => character.fields[key + '.' + state]) ?? ''
  );
}
function Separator() {
  return <div className="equipment-separator" />;
}

export function Fields({
  data,
  model,
  original,
  edit,
  draft,
  tab,
  warp,
}: EditorProps & {
  tab: string;
  warp?: {
    destination: number | '';
    setDestination: React.Dispatch<React.SetStateAction<number | ''>>;
  };
}) {
  const [preview, setPreview] = useState<{ name: string; value: string }>();
  const f = model.fields;
  const live = (k: string) => Number(preview?.name === k ? preview.value : f[k]);
  const mark = (k: string) => (original.fields[k] === f[k] ? '' : 'dirty');
  function field(name: string, label = title(name), attrs: { step?: number } = {}) {
    const id = ['x', 'y', 'z'].includes(name) ? name + 'pos' : name;
    const value = f[name] as string | number;
    const choices =
      name === 'gender'
        ? data.genders
        : name === 'startClass'
          ? data.classes
          : name === 'hairstyle'
            ? data.hairstyles
            : null;
    const maximum = data.maxima[name];
    const change = (v: Scalar) => {
      if (positions.includes(name)) warp?.setDestination('');
      return edit({ kind: 'field', name, value: v });
    };
    return (
      <label key={name} id={id + 'Label'} data-tooltip={help[id + 'Label']}>
        {label + ': '}
        {choices ? (
          <select
            id={id}
            aria-label={label}
            value={value}
            className={(name === 'hairstyle' ? 'hairstyle-select ' : '') + mark(name)}
            onChange={(e) => void change(Number(e.target.value))}
          >
            {!(value in choices) && <option value={value} hidden />}
            {Object.entries(choices).map(([i, text]) => (
              <option key={i} value={i}>
                {text}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id={id}
            label={label}
            value={value}
            baseline={original.fields[name] as string | number}
            draft={draft}
            change={(s) => change(typeof value === 'number' ? Number(s) : s)}
            preview={
              name === 'world' || colors.includes(name)
                ? (s) => setPreview(s === undefined ? undefined : { name, value: s })
                : undefined
            }
            {...(name === 'name'
              ? { maxLength: maximum }
              : maximum === undefined
                ? {}
                : { min: 0, max: maximum })}
            {...attrs}
          />
        )}
      </label>
    );
  }
  function equipment(name: string) {
    const label = model.equipment[name];
    return (
      <label key={name} id={name + 'Label'}>
        {title(name) + ':'}
        <span className="eq-text" id={name} data-tooltip={label} data-tooltip-if-truncated="true">
          {label}
        </span>
      </label>
    );
  }
  const float = { step: 0.001 };
  if (tab === 'char')
    return (
      <>
        <div className="grid">
          {field('name', 'Name')}
          {field('gender')}
          {field('startClass', 'Starting Class')}
          {field('phantomType')}
          {field('clearCount')}
        </div>
        <div className="hair-row">
          {field('hairstyle', 'Hair Style')}
          <fieldset>
            <legend>Hair Color (RGB 0–1)</legend>
            <div className="grid hair-color-grid">
              {colors.map((k) => field(k, k.slice(-1), float))}
              <div
                id="hairColorSample"
                className="color-sample"
                style={{
                  background: 'rgb(' + colors.map((k) => Math.round(live(k) * 255)).join(',') + ')',
                }}
              />
            </div>
          </fieldset>
        </div>
      </>
    );
  if (tab === 'world')
    return (
      <>
        <fieldset>
          <legend data-tooltip={help['Character Tendency']}>Character Tendency</legend>
          <div className="grid">{field('charTendency', 'Character', float)}</div>
        </fieldset>
        <fieldset>
          <legend data-tooltip={help['World Tendency']}>World Tendency</legend>
          <div className="grid">
            {field('nexusTendency', 'Nexus', float)}
            {data.tendencies.map((s, i) =>
              field('w' + (i + 1) + 'Tendency', 'W' + (i + 1) + ' (' + s + ')', float),
            )}
          </div>
        </fieldset>
        <div className="world-section-separator">
          <label className="checkbox" data-tooltip={help.archSealed}>
            <input
              id="archSealed"
              type="checkbox"
              className={mark('archSealed')}
              checked={!!f.archSealed}
              onChange={(e) =>
                void edit({ kind: 'field', name: 'archSealed', value: e.target.checked })
              }
            />
            Archdemon Sealed
          </label>
        </div>
        <fieldset>
          <legend>NPC State</legend>
          <div className="grid npc-state-grid">
            {npcs.map((key) => {
              const state = stateOf(model, key);
              return (
                <Fragment key={key}>
                  <span className="npc-name">{title(key)}</span>
                  <select
                    className={
                      'npc-state-select' + (state === stateOf(original, key) ? '' : ' dirty')
                    }
                    aria-label={title(key)}
                    id={key}
                    value={state}
                    onChange={(e) =>
                      void edit(
                        states.map((s) => ({
                          kind: 'field',
                          name: key + '.' + s,
                          value: e.target.value === s,
                        })),
                      )
                    }
                  >
                    {!state && <option value="" disabled hidden />}
                    {states.map((s) => (
                      <option key={s} value={s}>
                        {title(s)}
                      </option>
                    ))}
                  </select>
                </Fragment>
              );
            })}
          </div>
        </fieldset>
      </>
    );
  if (tab === 'warp' && warp) {
    const { destination, setDestination } = warp;
    return (
      <>
        <div className="grid">
          <label id="warpLocationLabel">
            Location:{' '}
            <select
              id="warpLocation"
              aria-label="Location"
              value={destination}
              onChange={(e) => {
                const index = Number(e.target.value);
                setDestination(index);
                void edit({ kind: 'warp', index }).then((ok) => {
                  if (!ok) setDestination((current) => (current === index ? '' : current));
                });
              }}
            >
              <option value="" disabled>
                Choose destination
              </option>
              {data.warps.map((text, i) => (
                <option key={i} value={i}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          {positions.map((key, i) =>
            field(key, key === 'rot' ? 'Rotation' : title(key), i > 1 ? float : {}),
          )}
        </div>
        <div className="warp-world-name-container">
          <span id="worldName" className="warp-world-name">
            {data.worlds[live('world')]}
          </span>
        </div>
      </>
    );
  }
  if (tab === 'spells')
    return (
      <div className="sub-tab-table-header">
        <div className="grid">
          {field('spellSlots', 'Spell Slots')}
          {field('miracleSlots', 'Miracle Slots')}
        </div>
        <Separator />
      </div>
    );
  return (
    <>
      <fieldset>
        <legend>Vitals</legend>
        <div className="vitals-grid">{vitals.map((k) => field(k))}</div>
      </fieldset>
      <fieldset>
        <legend>Stats</legend>
        <div className="stats-grid">
          {stats.map((k) => field(k, k.length === 3 ? k.toUpperCase() : title(k)))}
        </div>
        <Separator />
        <div className="stats-souls">
          {field('souls', 'Souls')}
          {field('soulMem', 'Soul Memory')}
          {field('levelsPurchased', 'Levels Purchased')}
        </div>
      </fieldset>
      <fieldset>
        <legend>Equipment</legend>
        <div className="equipment-grid">{gear.map(equipment)}</div>
        <Separator />
        <div className="equipment-grid equipment-quick">{quick.map(equipment)}</div>
      </fieldset>
      <div
        className="build-info"
        data-tooltip={help['build-info']}
        data-tooltip-if-truncated="true"
      >
        {help['build-info']}
      </div>
    </>
  );
}
