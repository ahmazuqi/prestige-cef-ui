# prestige-cef-ui

Browser UI assets for Prestige Roleplay open.mp CEF systems.

Hosted via GitHub raw URLs as external browsers — not bundled as local CEF resources.

## Structure

| Folder | System | Browser ID |
|--------|--------|-----------|
| `atm_ui/` | ATM | `41000 + playerid` |
| `bank_ui/` | Bank | `51000 + playerid` |
| `gov_ui/` | Government | `61000 + playerid` |

## Usage

Each `index.html` is served directly via `https://raw.githubusercontent.com/ahmazuqi/prestige-cef-ui/main/<folder>/index.html`.

The Pawn side uses `CEF_CreateBrowser` with these raw URLs — no `CEF_AddResource` required.

## Events

### ATM (`atm_ui`)
- JS → Pawn: `atm:ready`, `atm:close`, `atm:withdraw`, `atm:deposit`, `atm:lookup`, `atm:transfer`, `atm:history`
- Pawn → JS: `atm:open`, `atm:result`, `atm:lookupResult`, `atm:historyResult`

### Bank (`bank_ui`)
- JS → Pawn: `bank:ready`, `bank:close`, `bank:register`, `bank:deposit`, `bank:withdraw`, `bank:lookup`, `bank:transfer`, `bank:history`, `bank:changerek`, `bank:signpreview`
- Pawn → JS: `bank:open`, `bank:result`, `bank:lookupResult`, `bank:historyResult`, `bank:signResult`

### Government (`gov_ui`)
- JS → Pawn: `gov:tutup`, `gov:minta`, `gov:ktp_kirim`, `gov:ktp_mulai`, `gov:ktp_ttd`, `gov:prop_minta`, `gov:prop_jual`, `gov:perpanjang`
- Pawn → JS: `ktp:data`, `ktp:home`, `ktp:hasil`, `prop:item`, `prop:selesai`, `home:hasil`, `gov:renew_price`
