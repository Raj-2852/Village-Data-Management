Village Data



Act as an expert Full-Stack Web and Mobile App Developer. Build a complete, modern, responsive, and offline-capable **Village Household Data Management Dashboard** that works seamlessly as both a **Desktop Website** and an **Android APK** (using responsive Web/PWA standards, clean mobile-first UI, and smooth touch controls).

### 1. Visual Design & UI/UX
- Provide a clean, professional interface with a toggle between **Light Mode** and **AMOLED Dark Mode** (pure black background with rounded rectangular cards).
- Include a **System Language Toggle (English / తెలుగు)** at the top navigation bar.
- Dashboard must be strictly optimized for both wide desktop screens (table view) and mobile Android screens (horizontal scrollable compact tables + card view option).
- Top summary cards showing real-time counts: **Total Villages**, **Total Families**, and **Total Members**.

### 2. Village & Family Data Structure
- Allow users to **Create / Select Villages** so all data is strictly organized **Village-wise**.
- Every family must automatically get a unique **Family ID** (e.g., `VLG01-F001`, `VLG01-F002`) and appear in proper sequential order on the dashboard.
- **Required Columns for each member:**
  1. Serial Number (Auto-generated)
  2. **Name (Bilingual Input ONLY for Candidate/Member Names):** When adding or editing a member, provide two separate mandatory fields: `Name (English)` and `పేరు (Telugu)`.
  3. Relation (Dropdown: Head, Wife, Husband, Son, Daughter, Father, Mother, Other)
  4. Date of Birth (Date Picker)
  5. **Age (Auto-calculated dynamically from Date of Birth)**
  6. Rice Card Number
  7. Aadhaar Card Number (with basic 12-digit validation & optional privacy masking toggle in view mode)
  8. JOB Card Number (MGNREGS)
  9. Bank Account Number
  10. IFSC Code
  11. Mobile Number (10-digit validation)
  12. Education Details
  13. Remarks
- **Dynamic Extra Columns Feature:** Provide an **"+ Add Column"** button so the admin can add custom columns (e.g., Pension ID, Caste, Land Details) anytime, and those columns must automatically appear in the form, table, and PDF print.

### 3. Core Actions & Workflow
- **"Add New Family" Button:** Opens a clean modal/form to register a new household, automatically assigns a new `Family ID`, and adds the Head of the Family first.
- **"Add Family Member" Button:** Allows selecting an existing `Family ID` (from a searchable dropdown) to add new members under that exact family. Members must always stay grouped together under their Family ID in order.
- **Global Search & Filter:** Fast search by Name (English or Telugu), Family ID, Rice Card, Mobile Number, or Village.

### 4. Security (Admin Lock)
- By default, the dashboard opens in **View-Only Mode** to prevent accidental changes.
- Provide an **Admin Unlock / Edit Mode** button protected by an **Admin Password / PIN** (allow setting/changing the password in Settings).
- Editing existing records, deleting families/members, adding custom columns, or importing/wiping data must ONLY be allowed when Admin Mode is unlocked.

### 5. A4 Center-Fit Bilingual PDF Print
- Add a **"Print / Save PDF"** button for each Village (and also an option for a single Family).
- When clicked, generate a clean, print-ready **A4 PDF** (auto-selecting Portrait or Landscape based on column count) with the data **perfectly centered and fitted onto the A4 sheet** with crisp borders, page numbers, village title, and generation date.
- **Strict Language Rule for PDF:**
  - If the system language is set to **Telugu (తెలుగు)**, the PDF must render **Telugu fonts properly** (use Google Font `Noto Sans Telugu` / proper Unicode embedding) and print all candidate names using their **Telugu Name** field along with Telugu headers.
  - If the system language is set to **English**, the PDF must print all candidate names using their **English Name** field along with English headers.

### 6. Offline Storage & Extra Essential Features
- **Local Persistence:** Save all data locally using `IndexedDB` or `localStorage` so it works completely offline without internet (ideal for Android APK usage).
- **Backup & Restore:** Export/Import full village data as a **JSON backup file** and export tables to **Excel/CSV**.
- **Duplicate Check:** Warn the admin if a duplicate Aadhaar or Rice Card number is entered.
- **Validation & Toasts:** Show clear confirmation popups before deleting any family/member and toast notifications on save/update.

### 7. Deliverable Requirements
- Provide clean, modular, well-commented code ready to run immediately in the browser and easily package as an Android APK.
- Include proper Telugu font loading (`Noto Sans Telugu`) for both UI and PDF generation so Telugu text never breaks or appears as boxes.