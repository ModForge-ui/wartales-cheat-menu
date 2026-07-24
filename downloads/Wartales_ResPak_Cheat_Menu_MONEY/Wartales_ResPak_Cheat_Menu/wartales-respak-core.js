"use strict";

globalThis.WT = (() => {
  const utf8 = new TextDecoder("utf-8");
  const enc = new TextEncoder();

  class Reader {
    constructor(buffer) {
      this.view = new DataView(buffer);
      this.bytes = new Uint8Array(buffer);
      this.pos = 0;
    }
    need(n) {
      if (this.pos + n > this.bytes.length) throw new Error(`Unexpected end of PAK header at byte ${this.pos}.`);
    }
    u8() { this.need(1); return this.bytes[this.pos++]; }
    u32() { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
    i32() { this.need(4); const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
    f64() { this.need(8); const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; }
    str(n) { this.need(n); const s = utf8.decode(this.bytes.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
  }

  function normalizePath(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  }

  function parseNode(r) {
    const nameLen = r.u8();
    const name = r.str(nameLen);
    const flags = r.u8();
    if ((flags & 1) !== 0) {
      const count = r.u32();
      if (count > 5_000_000) throw new Error(`Unreasonable PAK directory entry count: ${count}.`);
      const content = [];
      for (let i = 0; i < count; i++) content.push(parseNode(r));
      return { name, directory: true, flags, content };
    }
    const position = (flags & 2) !== 0 ? r.f64() : r.u32();
    const size = r.u32();
    const checksum = r.u32();
    return { name, directory: false, flags, position, size, checksum };
  }

  function flatten(root) {
    const out = [];
    function visit(node, parent) {
      const here = normalizePath(parent ? `${parent}/${node.name}` : node.name);
      if (node.directory) {
        for (const child of node.content || []) visit(child, here);
      } else {
        out.push({ path: here, node });
      }
    }
    visit(root, "");
    return out;
  }

  function padLen(size, align) {
    if (align <= 1) return 0;
    const rem = size % align;
    return rem === 0 ? 0 : align - rem;
  }

  function inferAlignment(files, declaredDataSize) {
    const candidates = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
    for (const align of candidates) {
      let total = 0;
      for (const f of files) total += f.node.size + padLen(f.node.size, align);
      if (total === declaredDataSize) return align;
    }
    return 1;
  }

  async function inspectPak(file) {
    if (!file) throw new Error("Choose Wartales res.pak first.");
    if (file.size < 20) throw new Error("The selected file is too small to be a valid PAK.");

    const first = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (first[0] !== 0x50 || first[1] !== 0x41 || first[2] !== 0x4b) {
      throw new Error("This is not a Heaps PAK file (missing PAK signature).");
    }
    const fv = new DataView(first.buffer);
    const version = first[3];
    const headerSize = fv.getUint32(4, true);
    const dataSize = fv.getUint32(8, true);
    if (headerSize < 16 || headerSize > file.size) throw new Error(`Invalid PAK header size: ${headerSize}.`);
    if (headerSize > 512 * 1024 * 1024) throw new Error("The PAK header is unexpectedly large; refusing to load it in the browser.");

    const payloadLength = headerSize - 16;
    const payload = await file.slice(12, 12 + payloadLength).arrayBuffer();
    const marker = new Uint8Array(await file.slice(headerSize - 4, headerSize).arrayBuffer());
    if (String.fromCharCode(...marker) !== "DATA") throw new Error("PAK header is damaged or uses an unsupported layout (DATA marker missing).");

    const r = new Reader(payload);
    const root = parseNode(r);
    const files = flatten(root);
    if (!files.length) throw new Error("The PAK contains no files.");

    const positions = files.map(f => f.node.position);
    const allIntegers = positions.every(Number.isSafeInteger);
    const unique = new Set(positions).size === positions.length;
    let min = Infinity, max = -Infinity;
    for (const pos of positions) { if (pos < min) min = pos; if (pos > max) max = pos; }
    const pakDiff = allIntegers && unique && min >= 0 && max <= files.length - 1;
    const alignment = pakDiff ? inferAlignment(files, dataSize) : 1;

    let cursor = 0;
    const absoluteOffsets = new Map();
    if (pakDiff) {
      for (const f of [...files].sort((a, b) => a.node.position - b.node.position)) {
        absoluteOffsets.set(f.path, headerSize + cursor);
        cursor += f.node.size + padLen(f.node.size, alignment);
      }
    } else {
      for (const f of files) absoluteOffsets.set(f.path, headerSize + f.node.position);
    }

    let dataEntry = files.find(f => f.path.toLowerCase() === "data.cdb");
    if (!dataEntry) dataEntry = files.find(f => f.path.toLowerCase().endsWith("/data.cdb"));
    if (!dataEntry) throw new Error("data.cdb was not found inside this PAK. Select the main Wartales res.pak.");

    const absolute = absoluteOffsets.get(dataEntry.path);
    if (!Number.isSafeInteger(absolute) || absolute < headerSize || absolute + dataEntry.node.size > file.size) {
      throw new Error("data.cdb points outside the selected PAK; this PAK variant is unsupported.");
    }

    return {
      file,
      version,
      headerSize,
      dataSize,
      entryCount: files.length,
      pakDiff,
      alignment,
      dataPath: dataEntry.path,
      dataOffset: absolute,
      dataLength: dataEntry.node.size,
    };
  }

  async function readDataCdb(info) {
    const buffer = await info.file.slice(info.dataOffset, info.dataOffset + info.dataLength).arrayBuffer();
    let text = utf8.decode(new Uint8Array(buffer));
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  }

  function adler32(bytes) {
    const MOD = 65521;
    let a = 1;
    let b = 0;
    for (let i = 0; i < bytes.length; i++) {
      a += bytes[i];
      b += a;
      if ((i & 0x0fff) === 0x0fff) { a %= MOD; b %= MOD; }
    }
    a %= MOD; b %= MOD;
    return (((b << 16) | a) >>> 0);
  }

  function buildOverridePak(dataBytes, version = 0) {
    const name = enc.encode("data.cdb");
    const treeLength = 1 + 1 + 4 + 1 + name.length + 1 + 4 + 4 + 4;
    const headerSize = 16 + treeLength;
    const out = new Uint8Array(headerSize + dataBytes.length);
    const view = new DataView(out.buffer);
    let p = 0;
    out[p++] = 0x50; out[p++] = 0x41; out[p++] = 0x4b; out[p++] = version & 0xff;
    view.setUint32(p, headerSize, true); p += 4;
    view.setUint32(p, dataBytes.length, true); p += 4;

    // Root directory: empty name, directory flag, one child.
    out[p++] = 0;
    out[p++] = 1;
    view.setUint32(p, 1, true); p += 4;

    // data.cdb file entry.
    out[p++] = name.length;
    out.set(name, p); p += name.length;
    out[p++] = 0;
    view.setUint32(p, 0, true); p += 4;
    view.setUint32(p, dataBytes.length, true); p += 4;
    view.setUint32(p, adler32(dataBytes), true); p += 4;

    out[p++] = 0x44; out[p++] = 0x41; out[p++] = 0x54; out[p++] = 0x41; // DATA
    if (p !== headerSize) throw new Error(`Internal PAK writer error: ${p} != ${headerSize}.`);
    out.set(dataBytes, headerSize);
    return out;
  }

  function patchDatabase(db, selected, options = {}) {
    if (!db || !Array.isArray(db.sheets)) throw new Error("data.cdb does not contain the expected Wartales sheets array.");
    const report = [];
    const warnings = [];
    const requestedMoneyMultiplier = Number(options.moneyMultiplier);
    const moneyMultiplier = [2, 5, 10].includes(requestedMoneyMultiplier) ? requestedMoneyMultiplier : 5;

    const sheets = new Map();
    for (const s of db.sheets) if (s && typeof s.name === "string") sheets.set(s.name, s);

    function getLine(sheetName, id) {
      const s = sheets.get(sheetName);
      if (!s || !Array.isArray(s.lines)) return null;
      return s.lines.find(x => x && x.id === id) || null;
    }
    function setConstant(id, field, value, label) {
      const line = getLine("constant", id);
      if (!line) { warnings.push(`${label}: constant ${id} not found`); return false; }
      line[field] = value;
      report.push(label);
      return true;
    }
    function selectedOn(id) { return selected.has(id); }

    if (selectedOn("speed")) {
      setConstant("PlayerBaseSpeed", "value", 15, "Fast world movement");
      setConstant("PlayerRunSpeed", "value", 20, "Fast world sprint");
    }
    if (selectedOn("stamina")) {
      setConstant("RunStaminaHours", "value", 9999, "Very long sprint stamina");
      setConstant("RunStaminaRecovery", "value", 0.1, "Fast sprint recovery");
      setConstant("RunStaminaLowRecovery", "value", 0.1, "Fast low-stamina recovery");
    }
    if (selectedOn("ambush")) {
      setConstant("RoamingAmbushCloseDetection", "value", 0, "Ambush: no close detection penalty");
      setConstant("RoamingAmbushEnterForest", "value", 45000, "Ambush: strong forest window");
      setConstant("PlayerAmbushRadius", "value", 2000, "Ambush: large radius");
      setConstant("PlayerAmbushDelay", "value", 0, "Ambush: no delay");
      setConstant("PlayerAmbushRunDurationFactor", "value", 150, "Ambush: longer run window");
    }
    if (selectedOn("carry")) {
      const item = getLine("item", "AnimAccCarriage");
      const bonus = item && Array.isArray(item.baseBonus) ? item.baseBonus.find(x => x && x.attribute === "Transport") : null;
      if (bonus) { bonus.value = 2000; report.push("Saddlebags carry +2000"); }
      else warnings.push("Huge carry: AnimAccCarriage Transport bonus not found");
    }
    if (selectedOn("weightless")) {
      const itemSheet = sheets.get("item");
      const types = new Set(["Miscellaneous", "Component", "Flowers", "Tool", "ToolProd"]);
      let count = 0;
      for (const item of itemSheet?.lines || []) {
        if (item && types.has(item.type) && Object.prototype.hasOwnProperty.call(item, "weight")) { item.weight = 0; count++; }
      }
      if (count) report.push(`Weightless basic resources (${count} item definitions)`);
      else warnings.push("Weightless resources: no matching items found");
    }
    if (selectedOn("gather")) {
      setConstant("GatherRefillSlow", "value", 1, "Gather refill: slow mode");
      setConstant("GatherRefillNormal", "value", 2, "Gather refill: normal mode");
      setConstant("GatherRefillFast", "value", 3, "Gather refill: fast mode");
      setConstant("GatherRefillFactorExtreme", "value", 4, "Gather refill: extreme mode");
    }
    if (selectedOn("merchant")) {
      setConstant("MerchantRefillPerDaySlow", "value", 1, "Merchant restock: slow mode");
      setConstant("MerchantRefillPerDayNormal", "value", 5, "Merchant restock: normal mode");
      setConstant("MerchantRefillPerDayFast", "value", 10, "Merchant restock: fast mode");
      setConstant("MerchantFullRefillDays", "value", 1, "Merchant full restock daily");
    }
    if (selectedOn("profession")) {
      setConstant("JobXpLevels", "values", [{value:1},{value:2},{value:3},{value:4}], "Very fast profession leveling");
    }
    if (selectedOn("lockpick")) {
      setConstant("LockpickMinRangeRatio", "value", 1, "Easy lockpicking minimum range");
      setConstant("LockpickMaxRangeRatio", "value", 1, "Easy lockpicking maximum range");
    }
    if (selectedOn("fishing")) {
      setConstant("FishingDurationControl", "value", 0.01, "Near-instant fishing control");
    }
    if (selectedOn("forge")) {
      setConstant("ForgeHeatSpeedIncreaseMin", "value", 100, "Easy forging heat minimum");
      setConstant("ForgeHeatSpeedIncreaseMax", "value", 100, "Easy forging heat maximum");
      setConstant("ForgeDurationPerfectHeatMin", "value", 300, "Long perfect forge window minimum");
      setConstant("ForgeDurationPerfectHeatMax", "value", 300, "Long perfect forge window maximum");
      setConstant("ForgeOverlapTimerMin", "value", 0, "No forge overlap timer minimum");
      setConstant("ForgeOverlapTimerMax", "value", 0, "No forge overlap timer maximum");
    }
    if (selectedOn("puzzles")) {
      setConstant("NinePuzzle_Start_MinShuffleMoves", "value", 0, "Easy tomb tile puzzle shuffle");
      setConstant("NinePuzzle_Start_MaxWellPlaceTiles", "value", 8, "Easy tomb tile puzzle placement");
      const activity = sheets.get("activity");
      let count = 0;
      for (const row of activity?.lines || []) {
        if (row && (row.id === "CylinderPuzzle" || row.id === "BoardPuzzle")) {
          row.props = row.props || {};
          row.props.skipActivity = true;
          count++;
        }
      }
      if (count) report.push(`Skip supported activity puzzles (${count})`);
    }
    if (selectedOn("aptitude")) {
      setConstant("ExtraAttributePoint_InfluenceCost", "values", [{value:1},{value:3}], "Cheap extra aptitude points");
    }
    if (selectedOn("negotiation") || selectedOn("moneyboost")) {
      setConstant("MissionNegociationProbabilityInitialCursor", "value", 100, "Mission negotiation starts at 100%");
      setConstant("MissionNegociationProbabilityDecrement", "value", 0, "Mission negotiation has no probability loss");
      setConstant("MissionNegociationInfluenceChancePow", "value", 1, "Mission negotiation influence scaling");
      setConstant("MissionNegociationGoldMalus", "value", 0, "Mission negotiation has no gold penalty");
    }
    if (selectedOn("prisoners")) {
      setConstant("EscapeMalusAllyNextToPrisoner", "value", -100, "Prisoner escape heavily suppressed");
      setConstant("EscapeRadiusAllyNextToPrisoner", "value", 100, "Large prisoner supervision radius");
    }
    if (selectedOn("recipes")) {
      for (const id of ["CookingPotT2", "CookingPotT3"]) {
        const item = getLine("item", id);
        const perfect = item?.props?.bonuses?.find(x => x && x.bonus === "PerfectRecipe");
        if (perfect) { perfect.value = 100; report.push(`${id}: 100% perfect recipe bonus`); }
        else warnings.push(`Perfect recipes: ${id} bonus not found`);
      }
    }
    if (selectedOn("laundering") || selectedOn("moneyboost")) {
      const launderingValue = selectedOn("moneyboost") ? 100 * moneyMultiplier : 100;
      setConstant("MoneyLaunderingBase", "value", launderingValue, `Money laundering base ${launderingValue}`);
    }
    if (selectedOn("moneyboost")) {
      // Boost explicit Krown/gold rewards only inside mission-, contract-, and bounty-related sheets.
      // The matcher deliberately ignores costs, prices, chances, penalties, and unrelated values.
      let missionMoneyEdits = 0;
      const missionSheetPattern = /(mission|contract|bounty)/i;
      const moneyPattern = /(krown|crown|gold|money)/i;
      const excludedPattern = /(cost|price|fee|wage|salary|malus|penalty|deposit|tax|buy|purchase|spend|chance|probability|rate|cursor)/i;

      function multiplyPositive(obj, key) {
        const value = obj[key];
        if (!Number.isFinite(value) || value <= 0) return false;
        obj[key] = Math.max(value + 1, Math.round(value * moneyMultiplier));
        missionMoneyEdits++;
        return true;
      }

      function walkMissionMoney(node) {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const child of node) walkMissionMoney(child);
          return;
        }

        const currencyHint = String(node.currency ?? node.kind ?? node.type ?? "");
        const handled = new Set();
        if (moneyPattern.test(currencyHint)) {
          for (const key of ["value", "amount", "base", "min", "max", "quantity"]) {
            if (multiplyPositive(node, key)) handled.add(key);
          }
        }

        for (const [key, value] of Object.entries(node)) {
          if (handled.has(key)) continue;
          if (typeof value === "number") {
            if (moneyPattern.test(key) && !excludedPattern.test(key)) multiplyPositive(node, key);
          } else if (value && typeof value === "object") {
            walkMissionMoney(value);
          }
        }
      }

      for (const sheet of db.sheets) {
        if (sheet && missionSheetPattern.test(String(sheet.name || ""))) walkMissionMoney(sheet.lines || []);
      }
      if (missionMoneyEdits) report.push(`${moneyMultiplier}x mission/contract Krown rewards (${missionMoneyEdits} values)`);
      else warnings.push("Quick Krowns: no explicit mission Krown reward fields were detected in this game build");

      // Increase only price-like fields on obvious gems, antiques, treasures, and valuables.
      const itemSheet = sheets.get("item");
      const valuableIdPattern = /(ruby|saphir|sapphire|gem|jewel|antiqu|treasure|valuable|diamond|emerald|amber)/i;
      const priceFields = ["price", "sellPrice", "sellingPrice", "sellValue", "goldValue"];
      let valuableEdits = 0;
      for (const item of itemSheet?.lines || []) {
        if (!item || !valuableIdPattern.test(String(item.id || ""))) continue;
        const field = priceFields.find(key => Number.isFinite(item[key]) && item[key] > 0);
        if (!field) continue;
        item[field] = Math.max(item[field] + 1, Math.round(item[field] * moneyMultiplier));
        valuableEdits++;
      }
      if (valuableEdits) report.push(`${moneyMultiplier}x gem/antique selling values (${valuableEdits} items)`);
      else warnings.push("Quick Krowns: no supported gem/antique price fields were found");

      // Make companions carrying the Volunteer trait wage-free.
      let volunteerEdits = 0;
      for (const sheet of db.sheets) {
        for (const row of sheet?.lines || []) {
          if (!row || row.id !== "Volunteer") continue;
          if (Number.isFinite(row.value)) { row.value = 100; volunteerEdits++; }
          else if (row.props && Number.isFinite(row.props.value)) { row.props.value = 100; volunteerEdits++; }
          else if (row.props && Number.isFinite(row.props.fixedValue)) { row.props.fixedValue = 100; volunteerEdits++; }
        }
      }
      if (volunteerEdits) report.push("Volunteer trait gives 100% wage reduction");
      else warnings.push("Quick Krowns: Volunteer wage trait definition was not found");
    }
    if (selectedOn("levelcap")) {
      setConstant("MaxLevelLock", "value", 30, "Player level cap 30");
      const groups = getLine("constant", "MaxLevelGroups");
      if (groups && Array.isArray(groups.valueDifficulty)) {
        for (const d of groups.valueDifficulty) d.value = Number(d.difficulty) === 3 ? 32 : 31;
        report.push("Enemy group level cap extended");
      } else warnings.push("Level cap: MaxLevelGroups valueDifficulty not found");
    }

    return { db, report, warnings };
  }

  function encodeDatabase(db) {
    return enc.encode(JSON.stringify(db, null, "\t"));
  }

  return { inspectPak, readDataCdb, buildOverridePak, patchDatabase, encodeDatabase, adler32 };
})();
