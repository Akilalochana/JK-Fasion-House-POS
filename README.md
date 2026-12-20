# JK Fashion House POS

Software by **itative.com**.

A point-of-sale and back-office system for a retail (fashion) shop. It replaces the old Java `genius_pos.exe`.
It runs on the shop PC and is used in a browser. Other billing counters and phones on the shop Wi-Fi can connect to the same PC. It works without internet.

## 1. Install (shop's main PC)

1. Install **Node.js 24 or newer** from https://nodejs.org (LTS, Windows installer).
2. Copy this `new-pos` folder to the PC, for example `C:\JKFashionPOS`.
3. Double-click **`start-pos.bat`**. The first run installs and builds itself (this needs internet once).
4. Log in as **admin / admin123**. You must set a new password straight away.
5. In **Settings**:
   - Enter the shop name, address and phone.
   - Create a user for each cashier and manager.
   - Set the backup folder to a USB drive or a Google Drive / OneDrive folder.

To start the POS automatically when the PC turns on, put a shortcut to `start-pos.bat` in the `shell:startup` folder.

**Other counters:**
1. Edit `open-counter.bat` and set the main PC's address. The server prints this address when it starts, e.g. `http://192.168.1.10:3080`.
2. Copy the edited file to the other counter and double-click it.
3. Use a different counter name for each PC at login (Counter 1, Counter 2…).

**Printing:**
- Receipts are 80 mm.
- `start-pos.bat` opens Edge with `--kiosk-printing`, so receipts print straight to the Windows **default printer** with no print dialog. Set the receipt printer as the default printer.
- To open the cash drawer automatically, turn on "open cash drawer" in the receipt printer's driver settings.

## 2. Bring over the old system's data (once)

Make a fresh dump from the old system (or use the existing `.sql` file). Then, **before any new sales**, run:

```
npm run migrate-old -- "C:\path\to\jk_fashion_house 20260304 1117.sql"
```

This imports:
- 47 suppliers
- customers
- 316 items
- 6,583 bills
- 318 GRNs
- supplier payments and returns
- the current stock of every item

The totals were checked against the old database: sales Rs 21,955,060 and purchases Rs 16,501,279.92 match exactly.

> ⚠️ **Do a full stock count after switching over.** In the old records, 117 items show *negative* stock, because some deliveries were never entered as GRNs. Use **Items & Stock → Stock count**: scan every piece on the shelves and save. Until then, the setting "Allow selling when the system shows no stock" stays on.

Passwords from the old system cannot be converted. Create the users again in Settings.

## 3. Daily use

| When | What to do |
|---|---|
| Morning | **Shift / Day end**: enter the cash in the drawer, then **Open shift** |
| Billing | **Billing** screen: scan items, then F12 to pay, then Enter. F1 shows all shortcuts. |
| Customer returns | F8, then scan the bill number on the receipt, then choose the items. Refund by cash, credit note, or to the customer's account. Damaged items are not put back into stock. |
| Goods arrive | **Purchases → New GRN**: scan items, enter cost and the new selling price, then **Print labels** |
| Night | **Shift / Day end**: count notes and coins, then **Close shift**. The Z-report prints and a backup is made. |

**Roles:**
- **Cashier:** billing, returns with a receipt, customers, their own shift.
- **Manager:** everything a cashier does, plus items, stock, purchases, suppliers, reports, voids, and approvals.
- **Admin:** everything a manager does, plus users, settings, backups, and the activity log.

When a cashier goes over a limit, the screen asks for a manager's username and password, and the approval is logged. This covers:
- a discount above the shop's limit
- a price change
- a return without a receipt or after the return period
- a credit sale over the customer's limit

## 4. How the old system's problems were fixed

| Old problem | Now |
|---|---|
| Login crashed (NullPointerException) | All input is checked. Wrong passwords get a clear message. 5 wrong tries lock that username for 2 minutes. |
| Reports broke (missing parameter, lost DB connection after idle) | Uses the built-in SQLite database, with no connection to time out. Every report is covered by the automated end-to-end checks. |
| Crash when typing in number fields | Money and quantity inputs accept only numbers. The server checks every value again. |
| Supplier balance formula differed between screens | One balance formula is used everywhere (`server/services/balances.ts`). |
| Deleting an item or customer wiped its sales history | Nothing is ever deleted. Items, customers, suppliers and users are made *inactive*. Bills and GRNs are *voided* with a reason. |
| No foreign keys on payments | Every table has foreign keys, and nothing cascades on delete. |
| Stock rebuilt from 7 views on every query | Stock is stored per item and every change goes into a **stock ledger** (history per item). |
| No sizes or colours (bookshop fields) | Items have **variants** (size × colour), each with its own barcode, price and stock. |
| One shared admin login | Separate users with roles, manager approvals, and a full activity log. |
| Rounding differences (TRUNCATE vs ROUND) | All money is stored as whole cents. |
| No automatic backups | Backups at start-up, every 4 hours and at every day end. The newest 60 are kept, in a folder you choose. |
| Locked to the vendor (encrypted config, licence tied to the motherboard) | Plain settings in the app. You own the source code. |
| Each report duplicated for Sinhala | Sinhala item names print on receipts with a single setting. |

## 5. For developers

- **Stack:**
  - Node 24, which runs the TypeScript directly with no build step.
  - Express 5.
  - SQLite through Node's built-in `node:sqlite`.
  - React 19, Vite and Tailwind 4.
- **Commands:**
  - `npm run dev`: API on port 3080 and UI on port 5173, with hot reload.
  - `npm test`: business-rule tests.
  - `npm run typecheck`: type checks for both server and UI.
- **Data:** the database is `data/pos.db` and the backups are in `data/backups/`. To restore, stop the server, copy a backup over `data/pos.db`, and start it again.
- **Lost admin password:** run `npm run reset-admin`.
- **Code map:**
  - `server/schema.ts`: database tables.
  - `server/services/`: money and stock rules (sales, purchases, shifts, balances).
  - `server/routes/`: the API.
  - `client/src/pages/`: the screens.
  - `client/src/print/`: receipt, Z-report, GRN and label layouts.

### Not in this phase yet
- Gift vouchers
- Loyalty points
- Quotations
- Customer pole display
- SMS/WhatsApp receipts
- Cloud sync / multiple branches
- Full Sinhala interface (only item names on receipts are in Sinhala so far)
