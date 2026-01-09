document.addEventListener("DOMContentLoaded", () => {
  // This is the main function that sets up the entire page
  window.setupSettingsPage = function () {
    // --- Configuration ---
    const API_BASE_URL = "https://sala.runasp.net/api";
    const REPORT_ID = 5; // For Column Permissions
    const COLUMN_KEYS = [
      // Make sure this matches the IDs in HTML (without col_)
      "orderNumber",
      "status",
      "orderDate",
      "lastUpdate",
      "delayDays",
      "sinceLastUpdate",
      "policyNumber",
      "city",
      "shippingCompany",
      "country",
      "notes",
      "coverage",
    ]; // 💡 Labels for the ordering modal
    const COLUMN_LABELS = {
      orderNumber: "رقم الطلب",
      status: "الحالة",
      orderDate: "تاريخ الطلب",
      lastUpdate: "تاريخ اخر تحديث ", // Adjusted label
      delayDays: "(يوم) الطلب منذ", // Adjusted label
      sinceLastUpdate: "(يوم) التحديث منذ ",
      policyNumber: "رقم البوليصة",
      city: "المدينة",
      shippingCompany: "شركة الشحن",
      country: "الدولة",
      notes: "الملاحظات",
      coverage: "التغطية",
    }; // 💡 Local storage key for column order
    const COLUMN_ORDER_LS_KEY = "delayedReport_columnOrder_v2"; // Use the same key as the report page // --- State Variables ---

    let currentColumnOrder = []; // To store the current order
    let columnVisibility = {}; // To store visibility fetched from API // --- DOM Elements ---

    const saveColumnsBtn = document.getElementById("saveColumnsBtn");
    const openColumnOrderModalBtn = document.getElementById(
      "openColumnOrderModalBtn"
    ); // 💡 Button to open modal // --- Helper Functions ---

    function showMessage(elementId, message, isSuccess) {
      const messageDiv = document.getElementById(elementId);
      if (!messageDiv) return;
      messageDiv.textContent = message; // Adjusted colors for dark theme consistency
      messageDiv.className = `mt-3 p-3 rounded-lg text-center text-sm font-semibold ${
        isSuccess ? "bg-green-800 text-green-100" : "bg-red-800 text-red-100" // Darker success/error backgrounds
      }`;
      messageDiv.classList.remove("hidden");
      setTimeout(() => messageDiv.classList.add("hidden"), 4000);
    }

    async function getJson(res) {
      try {
        return await res.json();
      } catch {
        return null;
      }
    }

    function getAuthHeaders() {
      const backendToken = localStorage.getItem("token");
      const sallaToken = localStorage.getItem("salla_access_token");
      const authToken = backendToken || sallaToken; // Prioritize backend token if available
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
      return headers;
    }  // --- 💡 SECTION: Column Order (LocalStorage) ---
    /**
     * Gets the saved column order from local storage.
     * Ensures all MASTER_COLUMN_KEYS are present, adding new ones at the end.
     */

    function getColumnOrder() {
      try {
        const saved = localStorage.getItem(COLUMN_ORDER_LS_KEY);
        if (saved) {
          const savedKeys = JSON.parse(saved); // Filter out any keys that might have been removed from COLUMN_KEYS
          const validKeys = savedKeys.filter((k) => COLUMN_KEYS.includes(k)); // Find any keys present in COLUMN_KEYS but not in saved order (new columns)
          const newKeys = COLUMN_KEYS.filter((k) => !validKeys.includes(k));
          return [...validKeys, ...newKeys]; // Append new keys to the end
        }
      } catch (e) {
        console.warn("Could not load column order from localStorage", e);
      } // Return default order if nothing is saved or error occurred
      return [...COLUMN_KEYS];
    }
    /**
     * Saves the provided column order array to local storage.
     */

    function saveColumnOrder(orderArray) {
      try {
        // Ensure only valid keys are saved
        const validOrder = orderArray.filter((k) => COLUMN_KEYS.includes(k));
        localStorage.setItem(COLUMN_ORDER_LS_KEY, JSON.stringify(validOrder));
      } catch (e) {
        console.error("Could not save column order to localStorage", e);
      }
    } // --- SECTION: Column Permissions (API Driven) ---

    async function getAdminIdForCurrentUser() {
      // Prefers sala_admin_email if available, falls back to user_email
      const adminEmail = localStorage.getItem("sala_admin_email");
      const userEmail = localStorage.getItem("user_email");
      const emailToUse = adminEmail || userEmail; // Use admin first

      if (!emailToUse) {
        console.warn("No admin or user email found in localStorage.");
        return null;
      }

      try {
        // Use getUserId endpoint as it seems more direct
        const idRes = await fetch(`${API_BASE_URL}/Account/getUserId`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: emailToUse }),
        });
        if (!idRes.ok) {
          // Try the other endpoint if the first fails (e.g., if only user_email is set and they are not admin)
          if (userEmail && emailToUse === userEmail) {
            // Only try if we were using userEmail
            const res = await fetch(
              `${API_BASE_URL}/Account/getAdminByUserEmail/${encodeURIComponent(
                userEmail
              )}`
            );
            if (res.ok) {
              const admin = await getJson(res);
              return admin?.id || admin?.userId; // Return ID if found
            }
          }
          throw new Error(
            `Failed to get user ID for ${emailToUse}. Status: ${idRes.status}`
          );
        }
        const idData = await getJson(idRes);
        return idData?.userId;
      } catch (e) {
        console.error("getAdminIdForCurrentUser error:", e);
      }
      return null;
    }

    async function applyColumnPermissionsToUI(adminId) {
      try {
        const response = await fetch(
          `${API_BASE_URL}/ReportColumnPermissions/GetColumnPermission/${REPORT_ID}/${adminId}`,
          {
            headers: getAuthHeaders(),
          }
        );

        let permissions = {}; // Default to all visible if fetch fails or no permissions set
        if (response.ok) {
          const data = await getJson(response);
          permissions = data?.columnVisibility || {};
        } else {
          console.warn(
            `Failed to fetch column permissions: ${response.status}. Defaulting to all visible.`
          );
        } // Store fetched visibility state

        columnVisibility = {};
        COLUMN_KEYS.forEach((key) => {
          columnVisibility[key] = permissions[key] !== false; // Default to true if not present or explicitly false
          const checkbox = document.getElementById(`col_${key}`);
          if (checkbox) {
            checkbox.checked = columnVisibility[key];
          }
        });
      } catch (e) {
        console.error("Error applying column permissions:", e); // In case of error, default all checkboxes to checked and visibility to true
        columnVisibility = {};
        COLUMN_KEYS.forEach((key) => {
          columnVisibility[key] = true;
          const checkbox = document.getElementById(`col_${key}`);
          if (checkbox) checkbox.checked = true;
        });
      }
    }

    async function saveColumnPermissions() {
      const adminId = await getAdminIdForCurrentUser();
      if (!adminId) {
        showMessage(
          "columnsMessage",
          "⚠️ لم يتم العثور على معرّف المستخدم/الأدمن لحفظ الإعدادات.",
          false
        );
        return;
      }

      const newVisibilityMap = {};
      COLUMN_KEYS.forEach((col) => {
        const checkbox = document.getElementById(`col_${col}`);
        if (checkbox) newVisibilityMap[col] = checkbox.checked;
      }); // 💡 Update local storage order based on new visibility

      let currentOrder = getColumnOrder();
      let newOrder = [];
      let hiddenColumns = []; // Separate currently visible and hidden based on the *old* order

      currentOrder.forEach((key) => {
        if (newVisibilityMap[key]) {
          // If it should be visible now
          newOrder.push(key);
        } else {
          // If it should be hidden now
          hiddenColumns.push(key);
        }
      }); // Combine: newly visible (in their old relative order) + newly hidden (at the end)

      const finalNewOrder = [...newOrder, ...hiddenColumns];
      saveColumnOrder(finalNewOrder);
      currentColumnOrder = finalNewOrder; // Update state
      columnVisibility = { ...newVisibilityMap }; // Update visibility state // --- Now save the visibility to the API ---

      const payload = {
        columnVisibility: newVisibilityMap,
      };

      try {
        let response = await fetch(
          `${API_BASE_URL}/ReportColumnPermissions/UpdateColumnPermission/${REPORT_ID}/${adminId}`,
          {
            method: "PUT",
            headers: getAuthHeaders(),
            body: JSON.stringify(payload),
          }
        ); // If PUT fails (e.g., 404 Not Found), try POST to create new permissions

        if (!response.ok && response.status === 404) {
          console.log(
            "PUT failed with 404, attempting POST to create permissions..."
          );
          response = await fetch(
            `${API_BASE_URL}/ReportColumnPermissions/CreateColumnPermission`,
            {
              method: "POST",
              headers: getAuthHeaders(),
              body: JSON.stringify({
                userId: adminId, // Ensure correct property name based on API
                reportId: REPORT_ID,
                columnVisibility: newVisibilityMap,
              }),
            }
          );
        }

        if (response.ok) {
          showMessage(
            "columnsMessage",
            "✅ تم حفظ إعدادات عرض الأعمدة بنجاح",
            true
          );
        } else {
          const errorData = await getJson(response);
          console.error("API Error Data:", errorData);
          throw new Error(`Save failed with status ${response.status}`);
        }
      } catch (e) {
        console.error("Save columns API error:", e);
        showMessage(
          "columnsMessage",
          `⚠️ فشل حفظ إعدادات العرض: ${e.message}`,
          false
        );
      }
    } // --- 💡 SECTION: Column Order Modal Logic ---

    function initColumnOrderLogic() {
      const modal = document.getElementById("columnOrderModal");
      const openBtn = document.getElementById("openColumnOrderModalBtn"); // Corrected ID
      const closeBtn = document.getElementById("closeColumnOrderModal");
      const saveBtn = document.getElementById("saveColumnOrderBtn");
      const listContainer = document.getElementById("columnListContainer");
      let draggedItem = null;

      if (!modal || !openBtn || !closeBtn || !saveBtn || !listContainer) {
        console.error("One or more column order modal elements not found!");
        return; // Prevent errors if elements are missing
      } // Function to fill the modal list

      function populateColumnOrderModal() {
        listContainer.innerHTML = ""; // Clear previous items // Use the current order state
        currentColumnOrder.forEach((key) => {
          // IMPORTANT: Only add columns that are currently set to be VISIBLE
          if (COLUMN_LABELS[key] && columnVisibility[key] === true) {
            const item = document.createElement("div");
            item.className = "column-item";
            item.draggable = true;
            item.dataset.key = key;
            item.innerHTML = `
                            <span>
                              <span class="drag-handle">☰</span> ${COLUMN_LABELS[key]}
                            </span>
                            <div class="controls">
                              <button class="up" title="نقل لأعلى">▲</button>
                              <button class="down" title="نقل لأسفل">▼</button>
                            </div>`;
            listContainer.appendChild(item);
          }
        });
        updateDisabledButtons();
      } // Function to disable up/down buttons at list ends

      function updateDisabledButtons() {
        const items = listContainer.querySelectorAll(".column-item");
        items.forEach((item) => {
          const up = item.querySelector(".up");
          const down = item.querySelector(".down");
          if (up) up.disabled = false;
          if (down) down.disabled = false;
        });
        if (items.length > 0) {
          const firstUp = items[0].querySelector(".up");
          if (firstUp) firstUp.disabled = true;
          const lastDown = items[items.length - 1].querySelector(".down");
          if (lastDown) lastDown.disabled = true;
        }
      } // --- Drag and Drop Event Handlers ---

      listContainer.addEventListener("dragstart", (e) => {
        if (e.target.classList.contains("column-item")) {
          draggedItem = e.target;
          setTimeout(() => e.target.classList.add("dragging"), 0); // Add class after drag starts
        }
      });

      listContainer.addEventListener("dragend", (e) => {
        if (draggedItem) {
          draggedItem.classList.remove("dragging");
          draggedItem = null;
          updateDisabledButtons(); // Update buttons after drop
        }
      });

      listContainer.addEventListener("dragover", (e) => {
        e.preventDefault(); // Necessary to allow dropping
        const afterElement = getDragAfterElement(listContainer, e.clientY);
        const dragging = document.querySelector(".dragging");
        if (dragging) {
          if (afterElement == null) {
            // If dragging to the end
            listContainer.appendChild(dragging);
          } else {
            // If dragging between elements
            listContainer.insertBefore(dragging, afterElement);
          }
        }
      });

      function getDragAfterElement(container, y) {
        const draggableElements = [
          ...container.querySelectorAll(".column-item:not(.dragging)"),
        ];

        return draggableElements.reduce(
          (closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2; // Find vertical center
            if (offset < 0 && offset > closest.offset) {
              // If above center and closer than previous closest
              return { offset: offset, element: child };
            } else {
              return closest;
            }
          },
          { offset: Number.NEGATIVE_INFINITY }
        ).element; // Initial closest is negative infinity
      } // --- Up/Down Button Click Handler (Event Delegation) ---

      listContainer.addEventListener("click", (e) => {
        const item = e.target.closest(".column-item");
        if (!item) return; // Exit if click wasn't inside an item

        if (e.target.classList.contains("up")) {
          const prev = item.previousElementSibling;
          if (prev) listContainer.insertBefore(item, prev); // Move item before previous sibling
        }
        if (e.target.classList.contains("down")) {
          const next = item.nextElementSibling;
          if (next) listContainer.insertBefore(next, item); // Move next sibling before item
        }
        updateDisabledButtons(); // Update buttons after move
      }); // --- Modal Open/Close/Save Event Listeners ---

      openBtn.addEventListener("click", () => {
        populateColumnOrderModal(); // Fill list based on current visibility & order
        modal.classList.remove("hidden");
      });

      closeBtn.addEventListener("click", () => {
        modal.classList.add("hidden");
      });

      saveBtn.addEventListener("click", () => {
        // Read the new order of VISIBLE items from the DOM
        const newVisibleOrder = [...listContainer.children].map(
          (item) => item.dataset.key
        ); // Get the full current order (including hidden items)

        let fullOldOrder = getColumnOrder(); // Find items that were hidden (present in fullOldOrder but not in newVisibleOrder) // Maintain their relative order among themselves

        const hiddenColsOrdered = fullOldOrder.filter(
          (k) => !newVisibleOrder.includes(k)
        ); // Combine the new order of visible items with the hidden items appended at the end

        const newFullOrder = [...newVisibleOrder, ...hiddenColsOrdered];

        saveColumnOrder(newFullOrder); // Save the complete new order to localStorage
        currentColumnOrder = newFullOrder; // Update the state variable

        modal.classList.add("hidden"); // Close modal // No need to call generateDelayedReport or renderTableHeader here, // as this page only saves settings. The report page will read the new order.
        showMessage("columnsMessage", "✅ تم حفظ ترتيب الأعمدة بنجاح!", true); // Show success message
      }); // Optional: Close modal if clicking outside the content

      modal.addEventListener("click", (e) => {
        if (e.target === modal) {
          // Check if the click was directly on the backdrop
          modal.classList.add("hidden");
        }
      });
    } // --- Initial Setup ---

    async function initializePage() {
      // Setup event listeners
      if (saveColumnsBtn)
        saveColumnsBtn.addEventListener("click", saveColumnPermissions); // 1. Get the current saved order (or default)

      currentColumnOrder = getColumnOrder(); // 2. Get Admin ID

      const adminId = await getAdminIdForCurrentUser(); // 3. Apply API visibility settings to checkboxes AND update visibility state

      if (adminId) {
        await applyColumnPermissionsToUI(adminId);
      } else {
        // If no admin ID, default all to visible
        columnVisibility = {};
        COLUMN_KEYS.forEach((key) => {
          columnVisibility[key] = true;
          const checkbox = document.getElementById(`col_${key}`);
          if (checkbox) checkbox.checked = true;
        });
        showMessage(
          "columnsMessage",
          "⚠️ لم يتم العثور على معرّف المستخدم/الأدمن، سيتم عرض كل الأعمدة افتراضيًا.",
          false
        );
      } // 4. Initialize the column ordering modal logic (it will use currentColumnOrder and columnVisibility)

      initColumnOrderLogic();
    }

    initializePage(); // Start the setup process
  }; // Call the setup function if it exists (allows modular loading)

  if (typeof setupSettingsPage === "function") {
    setupSettingsPage();
  } else {
    console.error("setupSettingsPage function not found!");
  }
});
