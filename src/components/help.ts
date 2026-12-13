// Static help text from the original editor. Item and upgrade notes come from the Rust catalog.
export const help: Record<string, string> = {
  btnExport:
    'Export game files and profile metadata as a ZIP. Game encryption does not hide the account ID or encrypt the ZIP. Extra files are optional.',
  profileNumLabel:
    "Internal metadata byte (0x570 in PARAM.SFO) used by the game's save manager.\n• Real PS3: validates the save folder — wrong value may make it unrecognized\n• RPCS3: no visible effect\n• No gameplay impact — generally leave unchanged",
  accountId:
    'PSN ACCOUNT_ID — 16-byte identifier (32 hex chars) that binds the save to a PSN account.\n• Real PS3: must match your account or the save will not load. Copy it from one of your own saves.\n• RPCS3: typically all-zeros (0000…0000) — leave as-is.\n• Encrypted export: the value here is written into PARAM.SFO before building PARAM.PFD.',
  btnClose: 'Close current save and return to landing page — all unsaved changes will be discarded',
  phantomTypeLabel:
    'Character form state when loading the save (single byte).\n• 0 = Body form (alive) — full HP, can summon/invasion is enabled\n• 1 = Soul form (dead) — reduced HP (~50%, ~75% with Cling Ring)\n• 2+ = phantom colors used during online multiplayer (blue=co-op, red/black=invasion)\n• Offline: affects HP and whether you start alive or dead\n• Online: also determines your phantom color to other players\n• Practical use: set to 0 to revive without consuming a Stone of Ephemeral Eyes',
  clearCountLabel:
    'New Game+ cycle counter (0–255). Number of times the game has been completed.\n• 0 = first playthrough (NG)\n• 1 = NG+, 2 = NG++, etc.\n• Higher = harder enemies. Edit to jump to a higher difficulty cycle.',
  'Character Tendency':
    'Character Tendency — your personal karma (Pure White ↔ Pure Black), shown as the statue’s hue in the status menu. Pure White: +20% Soul Form attack & the Friend’s Ring from the Monumental. Pure Black: lowers Soul Form HP & unlocks Mephistopheles’ quests. Shifts white by killing Black Phantoms; black by invading hosts or killing NPCs.',
  'World Tendency':
    'World Tendency — each world’s alignment (+200 Pure White ↔ −200 Pure Black), shown by the Archstone’s hue on the status menu. Shifts White by killing that world’s bosses (+60/+90); Black by dying in Body Form there (−60) or killing NPCs. Changes register only when you return to the Nexus and carry into New Game+. Pure White: weaker enemies & +10–20% Soul Form attack. Pure Black: tougher enemies, better/rarer drops, plus Black Phantoms & Primeval Demons that unlock unique gear & events.',
  archSealed:
    'Archdemon Sealed — the central Nexus seal guarding the path to the Old One (the end-game). Checked = sealed shut, meaning you haven’t yet defeated all five Archdemons (each world’s final boss). Once the last Archdemon falls the seal opens, the Maiden in Black escorts you to the Old One, and she stops offering level-ups.',
  soulMemLabel:
    'Cumulative total of all souls ever earned (kills, bosses, consumed soul items).\n• Unlike “Souls”, this value never decreases when you spend or lose souls\n• Used by the game for online multiplayer matchmaking (co-op summon and invasion ranges)\n• Editing it shifts your online pairing pool without changing your actual level or stats\n• Lowering it may help you co-op with earlier-game players; raising it pushes you into later-game pools',
  levelsPurchasedLabel:
    'Total stat levels purchased via leveling (equivalent to Soul Level minus Starting Class base level).\n• VIT, INT, END, STR, DEX, Magic, Faith, Luck — the sum of your investment across all stats\n• Keep this consistent with the individual stat values to avoid in-game desync\n• Max is 712 (Soul Level cap in Demon’s Souls)',
  'build-info':
    '* Edit with caution. HP, MP, and Stamina depend on your stats and gear — changing them directly can cause unexpected behavior. Editing Levels Purchased can desync your soul record. The hotbar isn’t editable here (switch items in-game). Only change values you fully understand.',
  Class:
    'Weapon category for inventory sorting (hi-byte of sort ID). Groups weapons by type (e.g. 0x0f=curved swords, 0x10=straight swords, 0x36=bows, 0x3f=shields). When adding an item, copy this from an existing weapon of the same type.',
  'Class Idx':
    'Item-within-class ordering (lo-byte of sort ID). Controls the display order of weapons within the same category.',
  DUR: 'Durability — current condition of the armor. Stored in a parallel table indexed by the item’s Dur Idx (hidden).',
  'Item Type':
    'Goods family/tier for inventory grouping. Items sharing this value are the same type and appear adjacent in-game (e.g. 0x01=basic grass/hardstone, 0x65–0x6A=soldier/hero souls, 0xC9–0xD3=demon’s souls).',
  Slot: 'Armor slot type for inventory sorting (hi-byte of sort ID). Determines which body slot the armor sorts under: 0–999=head, 1000–1999=chest, 2000–2999=gauntlets, 3000–3999=leggings.',
  'Slot Idx':
    'Item-within-slot ordering (lo-byte of sort ID). Controls display order of armor within the same body slot.',
  'Ring Slot':
    'Ring sort index for inventory ordering. Sequential ring number (e.g. Ring of Great Strength=0x01, Cling Ring=0x13, Thief’s Ring=0x16).',
  'inv-warning':
    '* Editing items directly in the Inventory tab is risky and can corrupt your save. These edits bypass the game’s validation, so a single change can break weight limits, duplicate a unique item, misassign a category, set an invalid field value, or desync a hotbar slot — any of which may destabilize the game. Treat this tab as a sandbox, not a reliable workflow. To add items safely, use Thomas’s Storage instead: its dropdowns only offer valid choices, and the native deposit path keeps the save consistent.',
  Misc1:
    'Sort/category ID that controls how the spell is ordered and grouped in the in-game magic menu. The tens digit groups spells by category (0=basic/utility, 1=fire, 3=defensive, 5=utility). Miracles use low values (1–8).\n• Setting it to 0 is safe — the spell still works, it just appears at the top of the list instead of its natural category position.\n• When adding a new spell, copy this value from an existing spell of the same type so it sorts correctly.',
};
