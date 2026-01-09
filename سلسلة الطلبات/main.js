function initOrderSeriesReport() {
    console.log("Starting initOrderSeriesReport (Updated API + Smart Logic)...");

    const reportContainer = document.getElementById('main-content');
    if (!reportContainer) return;

    const salaToken = localStorage.getItem("salla_access_token");
    if (!salaToken) {
        reportContainer.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: التوكن غير موجود. يرجى تسجيل الدخول.</p>`;
        return;
    }
    const token = "Bearer " + salaToken;
    let merchantName = "";
    
    // متغيرات الحالة
    let isReportGenerated = false;
    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email") || "";

    // ✅ قاموس توحيد أسماء الدول (نفس المستخدم في التقرير الجغرافي)
    const COUNTRY_MAPPING = {
        "sa": "السعودية", "ksa": "السعودية", "saudi": "السعودية", "saudi arabia": "السعودية", "المملكة العربية السعودية": "السعودية",
        "ae": "الامارات", "uae": "الامارات", "united arab emirates": "الامارات", "الإمارات": "الامارات",
        "kw": "الكويت", "kuwait": "الكويت",
        "qa": "قطر", "qatar": "قطر",
        "om": "عمان", "oman": "عمان",
        "bh": "البحرين", "bahrain": "البحرين",
        "eg": "مصر", "egypt": "مصر",
        "jo": "الاردن", "jordan": "الاردن", "الأردن": "الاردن"
    };

    // --- الدوال المساعدة ---
    const toISODate = (d) => new Date(d).toISOString().split('T')[0];
    
    const norm = (s) => {
        if (!s) return "";
        return String(s).trim().toLowerCase()
            .replace(/[أإآ]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي');
    };

    // ✅ دالة تنسيق التاريخ للـ API (DD-MMM-YYYY)
    function formatDateForApi(dateStr) {
        if (!dateStr) return "";
        const [year, month, day] = dateStr.split("-");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthIndex = parseInt(month, 10) - 1;
        return `${day}-${months[monthIndex]}-${year}`;
    }

    // ✅ دالة للحصول على الاسم الموحد للدولة
    function normalizeCountryName(rawCountry) {
        if (!rawCountry) return "";
        const cleanName = norm(rawCountry);
        for (const [key, standardizedName] of Object.entries(COUNTRY_MAPPING)) {
            if (cleanName === norm(key) || cleanName.includes(norm(key))) {
                return standardizedName;
            }
        }
        return rawCountry; 
    }

    // حساب مفتاح الفترة (يومي/أسبوعي/شهري)
    function getPeriodKey(orderDateISO, interval) {
        if (!orderDateISO) return "";
        const d = new Date(orderDateISO);
        if (isNaN(d.getTime())) return "";

        if (interval === "daily") {
            return d.toISOString().split('T')[0];
        }

        if (interval === "weekly") {
            const weekStart = new Date(d);
            weekStart.setDate(d.getDate() - d.getDay()); // بداية الأسبوع (الأحد)
            return weekStart.toISOString().split('T')[0];
        }

        // monthly
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }

    const esc = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;

    async function fetchMerchantInfo() {
        try {
            const res = await fetch(`https://api.salla.dev/admin/v2/oauth2/user/info`, {
                headers: { Authorization: token, Accept: "application/json" }
            });
            if (res.status === 401) throw new Error("Unauthorized");
            const data = await res.json();
            return data?.data?.merchant?.name || data?.data?.name || "البراند_غير_معروف";
        } catch (e) {
            return "المتجر";
        }
    }

    // 🔥 دالة الجلب الجديدة (تستخدم API السيرفر مع Pagination Loop)
    async function fetchAllOrdersFromNewApi(email, startDate, endDate) {
        let allOrders = [];
        let pageNumber = 1;
        const pageSize = 200; 
        let totalPages = 1;

        if (!email) throw new Error("لم يتم العثور على البريد الإلكتروني.");

        const formattedStart = formatDateForApi(startDate);
        const formattedEnd = formatDateForApi(endDate);
        
        // لا نحتاج لفلتر شركة الشحن في هذا التقرير، نرسله فارغاً
        const courierParam = `&CourierName=`;

        try {
            do {
                const url = `https://sala.runasp.net/api/Orders/getStoreOrders?email=${encodeURIComponent(email)}&FromDate=${formattedStart}&ToDate=${formattedEnd}${courierParam}&PageNumber=${pageNumber}&PageSize=${pageSize}`;
                
                console.log(`Series Report Fetching Page ${pageNumber}:`, url); 

                const res = await fetch(url, { headers: { accept: "text/plain" } });
                
                if (!res.ok) {
                    const errorText = await res.text();
                    console.error("Server Error:", errorText);
                    throw new Error(`فشل الجلب (${res.status}) - ${errorText}`);
                }

                const responseData = await res.json();
                
                if (responseData.data && Array.isArray(responseData.data)) {
                    allOrders = allOrders.concat(responseData.data);
                }

                totalPages = responseData.totalPages || 1;
                
                // تحديث حالة التحميل
                const tbody = reportContainer.querySelector("#reportBody");
                if(tbody) {
                     tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">جاري جلب الصفحة ${pageNumber} من ${totalPages}...</td></tr>`;
                }

                pageNumber++;

            } while (pageNumber <= totalPages);

            return allOrders;

        } catch (error) {
            console.error("Error fetching orders from new API:", error);
            throw error;
        }
    }

    // =========================================================
    // 🔥 دالة المعالجة الموحدة (Series Logic)
    // =========================================================
    function processOrdersData(allOrders, interval, selectedCountryRaw) {
        const summary = {};
        let totals = { total: 0, executed: 0, delivered: 0, delivering: 0, cancelled: 0 };
        
        // توحيد اسم الدولة المختارة للفلترة
        const selectedCountry = selectedCountryRaw === 'all' ? 'all' : normalizeCountryName(selectedCountryRaw);

        allOrders.forEach(order => {
            // 1. استخراج التاريخ
            const rawDate = order.orderDate || (order.date && order.date.date) || order.date || order.created_at;
            const dateStr = rawDate ? (typeof rawDate === 'string' ? rawDate.split("T")[0].split(" ")[0] : "") : "";

            if (!dateStr) return;
            // ملاحظة: فلترة التاريخ تمت في السيرفر، لكن لا يمنع من التأكد
            
            // 2. فلترة الدولة
            const rawCountry = order.shippingCountry || order.shippingCountryName || order.country || order.countryCode || 
                              (order.shipments && order.shipments[0] && order.shipments[0].ship_to && order.shipments[0].ship_to.country);
            
            const countryNorm = normalizeCountryName(rawCountry);

            if (selectedCountry !== 'all') {
                // فلترة دقيقة: إذا كان الاسم الموحد لا يطابق ما اختاره المستخدم
                if (!countryNorm || !countryNorm.includes(selectedCountry)) return;
            }

            // 3. حساب الفترة
            const periodKey = getPeriodKey(dateStr, interval);
            if (!periodKey) return;

            if (!summary[periodKey]) {
                summary[periodKey] = { total: 0, executed: 0, delivered: 0, delivering: 0, cancelled: 0 };
            }

            // 4. تجميع الحالة
            const statusName = order.status || (order.status && order.status.name) || "";
            const s = norm(statusName);

            if (s === norm("تم التوصيل") || s.includes("delivered")) {
                summary[periodKey].delivered++;
                totals.delivered++; summary[periodKey].total++; totals.total++;
            } else if (s === norm("جاري التوصيل") || s.includes("delivering") || s.includes("in_transit")) {
                summary[periodKey].delivering++;
                totals.delivering++; summary[periodKey].total++; totals.total++;
            } else if (s === norm("تم التنفيذ") || s.includes("executed") || s.includes("completed")) {
                summary[periodKey].executed++;
                totals.executed++; summary[periodKey].total++; totals.total++;
            } else if (s === norm("ملغي") || s.includes("canceled") || s.includes("cancelled")) {
                summary[periodKey].cancelled++;
                totals.cancelled++;
                // عادة لا نضيف الملغي للإجمالي العام للطلبات النشطة، ولكن الكود السابق يضيفه للحساب
            }
        });

        return { summary, totals };
    }

    // --- 🔥 دالة توليد التقرير الرئيسية ---
    async function generateReport() {
        const tbody = reportContainer.querySelector("#reportBody");
        if (!tbody) return;
        tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">جاري الاتصال بالسيرفر...</td></tr>`;

        isReportGenerated = false;
        try {
            merchantName = await fetchMerchantInfo();
            const start = reportContainer.querySelector("#series-startDate").value;
            const end = reportContainer.querySelector("#series-endDate").value;
            const interval = reportContainer.querySelector("#series-interval").value || "monthly";
            const countryFilterRaw = reportContainer.querySelector("#series-countryFilter").value || "all";
            
            if (!start || !end) {
                alert("الرجاء اختيار التواريخ");
                tbody.innerHTML = "";
                return;
            }

            // 🔥 استخدام API الجديد
            const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end);

            // معالجة البيانات
            const { summary, totals } = processOrdersData(allOrders, interval, countryFilterRaw);

            if (Object.keys(summary).length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">لا توجد بيانات تطابق الفلاتر المحددة.</td></tr>`;
                return;
            }

            isReportGenerated = true;

            // رسم صف الإجماليات
            tbody.innerHTML = `
                <tr class="bg-gray-100 dark:bg-gray-700 font-bold">
                    <td class="px-6 py-3">الإجمالي الكلي</td>
                    <td class="px-6 py-3">${totals.total}</td>
                    <td class="px-6 py-3">${totals.executed}</td>
                    <td class="px-6 py-3">${totals.delivered}</td>
                    <td class="px-6 py-3">${totals.delivering}</td>
                    <td class="px-6 py-3">${totals.cancelled}</td>
                </tr>
            `;

            // رسم صفوف الفترات (مرتبة زمنياً)
            Object.keys(summary).sort().forEach(period => {
                const s = summary[period];
                tbody.innerHTML += `
                    <tr>
                        <td class="px-6 py-4">${period}</td>
                        <td class="px-6 py-4">${s.total}</td>
                        <td class="px-6 py-4">${s.executed}</td>
                        <td class="px-6 py-4">${s.delivered}</td>
                        <td class="px-6 py-4">${s.delivering}</td>
                        <td class="px-6 py-4">${s.cancelled}</td>
                    </tr>
                `;
            });

            // تفعيل الترحيل
            initPagination();

        } catch (error) {
            console.error("Error generating report:", error);
            const errorMsg = error.message === "Unauthorized" ? "خطأ في المصادقة." : `حدث خطأ: ${error.message}`;
            tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5 text-red-500">${errorMsg}</td></tr>`;
        }
    }

    function initPagination() {
        let rowsPerPage = parseInt(document.getElementById("rowsPerPage").value, 10) || 5;
        let currentPage = 1;
        const reportBody = reportContainer.querySelector("#reportBody");

        function renderPage(page) {
            const rows = Array.from(reportBody.querySelectorAll("tr"));
            // استثناء صف الإجمالي (أول صف)
            const dataRows = rows.slice(1); 
            const totalRows = dataRows.length;
            const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));

            dataRows.forEach(r => r.style.display = "none");
            
            const start = (page - 1) * rowsPerPage;
            const end = start + rowsPerPage;
            
            for (let i = start; i < end && i < totalRows; i++) {
                dataRows[i].style.display = "";
            }

            const pageInfo = document.getElementById("pageInfo");
            if(pageInfo) pageInfo.innerText = `الصفحة ${page} من ${totalPages}`;
            
            const rowsInfo = document.getElementById("rowsInfo");
            if(rowsInfo) {
                const fromRow = totalRows === 0 ? 0 : start + 1;
                const toRow = Math.min(end, totalRows);
                rowsInfo.innerText = `عرض ${fromRow} إلى ${toRow} من إجمالي ${totalRows}`;
            }

            const prevBtn = document.getElementById("prevPage");
            if(prevBtn) prevBtn.disabled = page === 1;
            
            const nextBtn = document.getElementById("nextPage");
            if(nextBtn) nextBtn.disabled = page === totalPages || totalRows === 0;
        }

        document.getElementById("rowsPerPage").onchange = (e) => {
            rowsPerPage = parseInt(e.target.value, 10) || 5;
            currentPage = 1; renderPage(currentPage);
        };
        document.getElementById("prevPage").onclick = () => { if (currentPage > 1) { currentPage--; renderPage(currentPage); } };
        document.getElementById("nextPage").onclick = () => {
            const rows = Array.from(reportBody.querySelectorAll("tr")).slice(1);
            const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
            if (currentPage < totalPages) { currentPage++; renderPage(currentPage); }
        };
        renderPage(1);
    }

async function downloadCSV() { 
    if (!isReportGenerated && !confirm("لم يتم توليد التقرير بعد. هل تريد تحميل البيانات مباشرة؟")) {
        return;
    }

    if (!userEmail) {
        alert("خطأ: لم يتم العثور على إيميل المستخدم.");
        return;
    }

    // قراءة المدخلات
    const start = reportContainer.querySelector("#series-startDate").value;
    const end = reportContainer.querySelector("#series-endDate").value;
    const interval = reportContainer.querySelector("#series-interval").value || "monthly";
    const countryFilterRaw = reportContainer.querySelector("#series-countryFilter").value || "all";

    const btn = reportContainer.querySelector('#series-download-csv-btn');
    const oldText = btn ? btn.innerText : "";
    if(btn) btn.innerText = "جاري التحضير...";
    
    try {
        // ✅ جلب البيانات
        const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end);

        if (allOrders.length === 0) {
            alert("⚠️ لا توجد بيانات لتحميلها.");
            if(btn) btn.innerText = oldText;
            return;
        }

        // معالجة البيانات
        const { summary, totals } = processOrdersData(allOrders, interval, countryFilterRaw);

        if (Object.keys(summary).length === 0) {
            alert("⚠️ لا توجد بيانات تطابق الفلاتر.");
            if(btn) btn.innerText = oldText;
            return;
        }

        // --- دالة تنسيق الأرقام (فواصل آلاف) ---
        const fmt = (num) => {
            return (num || 0).toLocaleString('en-US');
        };

        // --- 1. حل مشكلة اسم المتجر ---
        let finalMerchantName = "تقرير المتجر";
        
        // محاولة 1: استخدام المتغير الموجود في النطاق
        try {
            if (typeof merchantName !== 'undefined' && merchantName) {
                finalMerchantName = merchantName;
            }
        } catch (e) {}

        // محاولة 2: إذا لم نجد الاسم، نجلبه باستخدام التوكن المخزن
        if (finalMerchantName === "تقرير المتجر") {
            try {
                const storedToken = localStorage.getItem("salla_access_token");
                if (storedToken) {
                     const infoUrl = `https://api.salla.dev/admin/v2/oauth2/user/info`;
                     const res = await fetch(infoUrl, { 
                         headers: { Authorization: "Bearer " + storedToken, Accept: "application/json" } 
                     });
                     if (res.ok) {
                         const data = await res.json();
                         if (data?.data?.merchant?.name) {
                             finalMerchantName = data.data.merchant.name;
                         }
                     }
                }
            } catch (err) {
                console.warn("فشل جلب اسم المتجر احتياطياً:", err);
            }
        }

        // إعداد التوقيت
        const now = new Date();
        const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
        const timeString = now.toLocaleTimeString('en-US', { 
            timeZone: 'Asia/Riyadh',
            hour: '2-digit', 
            minute: '2-digit', 
            hour12: true 
        });
        const displayDateTime = `${todayStr} | ${timeString}`;

        // تعريف العناوين
        const headers = ["الفترة", "العدد الكلي", "تم التنفيذ", "تم التوصيل", "جاري التوصيل", "ملغي"];
        const pinkColor = "#FFC0CB"; 
        const totalColumns = headers.length + 1;

        // --- 2. بناء ملف الإكسل ---
        let tableContent = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="UTF-8">
            <style>
                td, th { font-family: Arial, sans-serif; font-size: 12px; text-align: center; }
                .header-title { font-size: 18px; font-weight: bold; height: 40px; }
                .header-info { font-size: 14px; font-weight: bold; }
                .total-row { font-weight: bold; background-color: #e8e8e8; }
                /* تنسيق خاص للإكسل ليظهر فواصل الآلاف */
                .num-cell { mso-number-format:"\\#\\,\\#\\#0"; }
            </style>
        </head>
        <body>
        <table border="1" style="border-collapse: collapse;">
            <thead>
                <tr>
                    <td colspan="${totalColumns}" class="header-title" style="background-color: #f2f2f2;">تقرير سلسلة الطلبات (Orders Series)</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info">اسم المتجر: ${finalMerchantName}</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info" style="border-bottom: 2px solid #000;">تاريخ ووقت التقرير: ${displayDateTime}</td>
                </tr>
                <tr><td colspan="${totalColumns}"></td></tr>

                <tr>
                    <th style="background-color: ${pinkColor}; color: black; padding: 5px;">#</th>
                    ${headers.map(h => `<th style="background-color: ${pinkColor}; color: black; padding: 5px;">${h}</th>`).join('')}
                </tr>
            </thead>
            <tbody>`;

        // --- 3. إضافة صف الإجمالي ---
        tableContent += `<tr class="total-row">
            <td style="background-color: ${pinkColor};">-</td>
            <td>الإجمالي الكلي</td>
            <td class="num-cell">${fmt(totals.total)}</td>
            <td class="num-cell">${fmt(totals.executed)}</td>
            <td class="num-cell">${fmt(totals.delivered)}</td>
            <td class="num-cell">${fmt(totals.delivering)}</td>
            <td class="num-cell" style="color: red;">${fmt(totals.cancelled)}</td>
        </tr>`;

        // --- 4. إضافة الصفوف ---
        const sortedPeriods = Object.keys(summary).sort();
        
        sortedPeriods.forEach((period, index) => {
            const s = summary[period];
            tableContent += `<tr>
                <td style="background-color: ${pinkColor}; font-weight: bold;">${index + 1}</td>
                <td style="text-align: right; direction: ltr;">${period}</td>
                <td class="num-cell">${fmt(s.total)}</td>
                <td class="num-cell">${fmt(s.executed)}</td>
                <td class="num-cell">${fmt(s.delivered)}</td>
                <td class="num-cell">${fmt(s.delivering)}</td>
                <td class="num-cell">${fmt(s.cancelled)}</td>
            </tr>`;
        });

        tableContent += `</tbody></table></body></html>`;

        // --- 5. التحميل ---
        const blob = new Blob([tableContent], { type: "application/vnd.ms-excel;charset=utf-8" });
        const link = document.createElement("a");
        const timeForFileName = timeString.replace(/:/g, "-").replace(" ", ""); 
        
        link.href = URL.createObjectURL(blob);
        link.download = `Orders_Series_${finalMerchantName}_${todayStr}_${timeForFileName}.xls`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("Error generating Excel (series):", error);
        alert("حدث خطأ أثناء توليد ملف Excel: " + error.message);
    } finally {
        if(btn) btn.innerText = oldText || "📥 تحميل CSV";
    }
}

    // PDF download
    async function downloadPDF() {
        if (!isReportGenerated) {
            alert("⚠️ الرجاء توليد التقرير أولاً.");
            return;
        }

        const reportWrapper = reportContainer.querySelector("#reportWrapper");
        const paginationControls = document.getElementById("paginationControls");
        if (paginationControls) paginationControls.style.display = "none";
        
        if (!reportWrapper) { alert("⚠️ عنصر التقرير غير موجود."); if (paginationControls) paginationControls.style.display = ""; return; }
        
        // إظهار الصفوف المخفية قبل الطباعة
        const tbody = reportContainer.querySelector("#reportBody");
        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.forEach(r => r.style.display = "");

        const hasDataRows = rows.length > 0;
        if (!hasDataRows) { alert("⚠️ لا توجد بيانات لتصديرها."); if (paginationControls) paginationControls.style.display = ""; return; }

        const today = toISODate(new Date());
        const tempInfoDiv = document.createElement('div');
        tempInfoDiv.id = 'temp-pdf-header-info';
        tempInfoDiv.style.textAlign = 'right';
        tempInfoDiv.style.marginBottom = '10px';
        tempInfoDiv.style.direction = 'rtl';
        tempInfoDiv.innerHTML = `<h3 style="display:inline; margin-left: 20px;">تقرير سلسلة الطلبات - ${merchantName}</h3>
                                 <span style="font-weight: bold; margin-right: 20px;">تاريخ التقرير: ${today}</span>`;
        reportWrapper.prepend(tempInfoDiv);

        const originalAnimation = window.Chart?.defaults?.animation;
        if (window.Chart && Chart.defaults) Chart.defaults.animation = false;
        try {
            const canvas = await html2canvas(reportWrapper, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
            if (window.Chart && Chart.defaults) Chart.defaults.animation = originalAnimation;
            
            const imgData = canvas.toDataURL("image/png");
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: "l", unit: "pt", format: "a4" });
            
            const pageW = doc.internal.pageSize.getWidth();
            const pageH = doc.internal.pageSize.getHeight();
            const margin = 20;
            const imgW = pageW - margin * 2;
            const ratio = imgW / canvas.width;
            const imgH = canvas.height * ratio;
            const pageContentH = pageH - margin * 2;
            if (imgH <= pageContentH) {
                doc.addImage(imgData, "PNG", margin, margin, imgW, imgH);
            } else {
                let position = 0;
                while (position < imgH) {
                    doc.addImage(imgData, 'PNG', margin, margin - position, imgW, imgH);
                    position += pageContentH;
                    if (position < imgH) doc.addPage();
                }
            }
            
            const fileName = `تقرير_سلسلة_الطلبات_${merchantName}_${today}.pdf`;
            doc.save(fileName);
            
        } catch (err) {
            if (window.Chart && Chart.defaults) Chart.defaults.animation = originalAnimation;
            console.error("PDF generation error:", err);
            alert("حدث خطأ أثناء إنشاء ملف PDF.");
        } finally {
            if (paginationControls) paginationControls.style.display = "";
            if (tempInfoDiv) tempInfoDiv.remove();
            // إعادة الباجينيشن
            initPagination();
        }
    }

    // Bind buttons
    reportContainer.querySelector('#series-generate-report-btn')?.addEventListener('click', generateReport);
    reportContainer.querySelector('#series-download-csv-btn')?.addEventListener('click', downloadCSV);
    reportContainer.querySelector('#series-download-pdf-btn')?.addEventListener('click', downloadPDF);
    
    // Default dates
    const startInp = reportContainer.querySelector("#series-startDate");
    const endInp = reportContainer.querySelector("#series-endDate");
    if (startInp && endInp) {
        const today = new Date();
        endInp.value = toISODate(today);
        const lastYear = new Date();
        lastYear.setFullYear(today.getFullYear() - 1);
        startInp.value = toISODate(lastYear);
    }
}