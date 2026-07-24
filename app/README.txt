WARTALES RES.PAK CHEAT MENU BUILDER
===================================

WHAT THIS IS
------------
This is a local, browser-based builder for Wartales by Shiro Games.
It reads data.cdb from your CURRENT res.pak and creates a small resN.pak
override containing the selected static cheats.

It does NOT overwrite the original res.pak.
It does NOT inject DLLs, patch memory, bypass anti-cheat, or require Cheat Engine.

QUICK KROWNS OPTION
-------------------
The builder now includes a selectable 2x, 5x, or 10x Quick Krowns bundle.
Depending on definitions available in your installed game build, it:
- multiplies explicit Krown/gold rewards in mission, contract and bounty sheets
- multiplies supported gem, antique and valuable-item price fields
- increases the money-laundering base
- gives the Volunteer trait 100% wage reduction
- enables guaranteed mission negotiation with no gold-loss penalty

The build log lists every group applied and warns when a definition is absent.
The money option is intentionally not enabled by the Recommended preset.

INSTALL / USE
-------------
1. Extract this entire folder.
2. Close Wartales.
3. Run Start_Wartales_ResPak_Cheat_Menu.bat.
4. Select the ORIGINAL res.pak from the Wartales installation folder.
   Steam: right-click Wartales > Manage > Browse local files.
5. Select cheats.
6. Choose the output number and click Build.
   - No other override mods: res1.pak
   - Existing res1.pak: create res2.pak
   - Existing res1.pak and res2.pak: create res3.pak
7. Copy the downloaded resN.pak into the Wartales folder beside Wartales.exe.
8. Start Wartales and test on a BACKUP of your save.

UNINSTALL
---------
Close Wartales and delete the generated resN.pak.
The original res.pak remains unchanged.

IMPORTANT LIMITATIONS
---------------------
- The menu configures cheats BEFORE the game launches. These are not F7 hotkeys.
- A data-only res.pak cannot reliably provide runtime god mode, one-hit kills,
  or edit current Krowns without changing compiled game code or a save.
- Game updates can rename definitions. The builder reports missing definitions
  instead of silently pretending they worked.
- Do not use Experimental Level Cap 30 on an important save without a backup.
- Existing overhaul mods may conflict because the highest sequential resN.pak
  overrides data.cdb from earlier PAK files.

TECHNICAL NOTES
---------------
The tool reads the Heaps hxd.fmt.pak tree, extracts only data.cdb using the
browser File API, edits its JSON definitions, computes Adler-32, and builds a
minimal Heaps PAK override. The original multi-gigabyte archive is never loaded
fully into memory.

Tested internally with synthetic Heaps PAK files, including:
- normal offset-based entries
- nested directory entries
- data.cdb extraction
- JSON patching
- output resN.pak parsing and Adler-32 verification

The final generated PAK still needs testing against your installed Wartales
build because this package does not contain your copyrighted game files.

IMPORTANT STARTUP NOTE
----------------------
This fixed build is self-contained: the JavaScript core is embedded directly in the HTML.
It resolves the previous “WT is not defined” startup error. Extract the ZIP before running the BAT file.
