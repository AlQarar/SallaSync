function initDashboardPage() {
    console.log("Starting initDashboardPage (Customers This Month Only)...");

    const container = document.getElementById('main-content');
    if (!container) {
        console.error("Dashboard container not found!");
        return;
    }

    const salaToken = localStorage.getItem("salla_access_token");
    if (!salaToken) {
        container.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: توكن سلة غير موجود. يرجى إعادة تسجيل الدخول.</p>`;
        return;
    }
    
    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email") || "";

    // --- دوال مساعدة ---
    const toISODate = (d) => new Date(d).toISOString().split('T')[0];
    const norm = (s) => (s || "").toString().trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

    // تنسيق التاريخ للـ API
    function formatDateForApi(date) {
        const d = new Date(date);
        const day = String(d.getDate()).padStart(2, '0');
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthName = months[d.getMonth()];
        const year = d.getFullYear();
        return `${day}-${monthName}-${year}`;
    }

    // دالة الجلب
    async function fetchDashboardData() {
        let allOrders = [];
        let pageNumber = 1;
        const pageSize = 500; 
        let totalPages = 1;
        let grandTotalCount = 0; 

        if (!userEmail) {
            container.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: لم يتم العثور على البريد الإلكتروني.</p>`;
            return;
        }

        const today = new Date();
        const startDate = new Date("2020-01-01"); 
        const endDate = new Date(today);
        endDate.setDate(today.getDate() + 1);

        const formattedStart = formatDateForApi(startDate);
        const formattedEnd = formatDateForApi(endDate);
        
        const baseUrl = `https://sala.runasp.net/api/Orders/getStoreOrders`;

        try {
            const loader = container.querySelector('#dashboard-loader');
            if (loader) loader.style.display = 'flex';

            do {
                const url = `${baseUrl}?email=${encodeURIComponent(userEmail)}&FromDate=${formattedStart}&ToDate=${formattedEnd}&PageSize=${pageSize}&PageNumber=${pageNumber}&GetAll=false`;
                
                console.log(`Dashboard Fetching Page ${pageNumber}:`, url);

                const res = await fetch(url, { headers: { accept: "text/plain" } });
                
                if (!res.ok) {
                    const errorText = await res.text();
                    console.error("Server Error Detail:", errorText);
                    throw new Error(`API Error: ${res.status}`);
                }

                const responseData = await res.json();
                
                if (pageNumber === 1) {
                    grandTotalCount = responseData.totalCount || 0;
                }

                if (responseData.data && Array.isArray(responseData.data)) {
                    allOrders = allOrders.concat(responseData.data);
                }

                totalPages = responseData.totalPages || 1;
                pageNumber++;

            } while (pageNumber <= totalPages);

            return { allOrders, grandTotalCount };

        } catch (error) {
            console.error("Error fetching dashboard data:", error);
            throw error;
        }
    }

    // --- الدالة الرئيسية لتحديث البيانات ---
    async function updateDashboardData() {
        try {
            const { allOrders, grandTotalCount } = await fetchDashboardData();

            // إعداد التواريخ الحالية
            const today = new Date();
            const todayStr = toISODate(today); 
            const currentYear = today.getFullYear();
            const currentMonthIndex = today.getMonth(); 
            
            const arabicMonths = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
            const currentMonthName = arabicMonths[currentMonthIndex];

            // المتغيرات
            const monthlySales = Array(12).fill(0);
            let totalSalesAllTime = 0;
            let ordersToday = 0;
            let ordersShipping = 0;
            let cancelledOrdersLast7Days = 0;
            const uniqueCustomersThisMonth = new Set(); // ✅ متغير لعملاء هذا الشهر فقط

            const validSaleStatuses = ["delivered", "completed", "in_progress", "delivering", "تم التنفيذ", "جاري التوصيل", "تم التوصيل"];
            const shippingStatuses = [ "delivering", "جاري التوصيل" ];
            const cancelledStatuses = ["canceled", "cancelled", "ملغي"];

            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(today.getDate() - 7);
            sevenDaysAgo.setHours(0,0,0,0);

            allOrders.forEach(order => {
                const rawDate = order.orderDate || order.date;
                if (!rawDate) return;
                
                const orderDateObj = new Date(rawDate);
                const orderDateStr = toISODate(orderDateObj);
                const statusRaw = order.statusSlug || order.status || "";
                const status = norm(statusRaw);
                const amount = parseFloat(order.totalAmount || 0);

                // ✅ منطق حساب العملاء (لهذا الشهر فقط)
                const customerIdentifier = order.customerMobile || order.customerEmail || order.customerName;
                if (customerIdentifier) {
                    // التحقق من أن الطلب تم في نفس الشهر والسنة الحالية
                    if (orderDateObj.getMonth() === currentMonthIndex && orderDateObj.getFullYear() === currentYear) {
                        uniqueCustomersThisMonth.add(customerIdentifier);
                    }
                }

                // باقي الحسابات كما هي...
                if (validSaleStatuses.some(s => status.includes(norm(s)))) {
                    totalSalesAllTime += amount; 
                    if (orderDateObj.getFullYear() === currentYear) {
                        const month = orderDateObj.getMonth();
                        monthlySales[month] += amount;
                    }
                }
                
                if (orderDateStr === todayStr) {
                    ordersToday++;
                }

                if (shippingStatuses.some(s => status.includes(norm(s)))) {
                    ordersShipping++;
                }

                if (cancelledStatuses.some(s => status.includes(norm(s)))) {
                     if (orderDateObj >= sevenDaysAgo) {
                        cancelledOrdersLast7Days++;
                     }
                }
            });

            // --- تحديث الواجهة ---
            
            const emailDisp = userEmail;
            const userNameEl = container.querySelector('#welcome-user-name');
            if(userNameEl) userNameEl.textContent = emailDisp ? emailDisp.split('@')[0] : '[المستخدم]';
            
            const totalOrdEl = container.querySelector('#metric-total-orders');
            if(totalOrdEl) totalOrdEl.textContent = grandTotalCount.toLocaleString('ar-EG');

            const salesValueElement = container.querySelector('#metric-total-sales');
            if (salesValueElement) {
                salesValueElement.textContent = monthlySales[currentMonthIndex].toLocaleString('ar-EG', { minimumFractionDigits: 2 });
                const salesLabelElement = salesValueElement.parentElement?.previousElementSibling;
                if (salesLabelElement) salesLabelElement.textContent = `مبيعات شهر ${currentMonthName}`;
            }

            const totalSalesYearEl = container.querySelector('#total-sales-year');
            if(totalSalesYearEl) totalSalesYearEl.textContent = totalSalesAllTime.toLocaleString('ar-EG', { style: 'currency', currency: 'SAR' });

            const ordTodayEl = container.querySelector('#stats-orders-today');
            if(ordTodayEl) ordTodayEl.textContent = ordersToday;

            const ordShipEl = container.querySelector('#stats-orders-shipping');
            if(ordShipEl) ordShipEl.textContent = ordersShipping;

            // ✅ تحديث عدد العملاء (عملاء الشهر الحالي فقط)
            const custEl = container.querySelector('#stats-total-customers');
            if(custEl) custEl.textContent = uniqueCustomersThisMonth.size.toLocaleString('ar-EG');
            
            // (اختياري) تحديث عنوان الكارت ليوضح أنه لهذا الشهر
            const custLabelEl = custEl?.parentElement?.querySelector('p.text-gray-500'); // أو التحديد بالكلاس المناسب
            if (custLabelEl) custLabelEl.textContent = `العملاء (شهر ${currentMonthName})`;


            const cancelEl = container.querySelector('#stats-cancelled-orders');
            if(cancelEl) cancelEl.textContent = cancelledOrdersLast7Days;

            renderSalesChart(monthlySales);

            const loader = container.querySelector('#dashboard-loader');
            const contentWrapper = container.querySelector('#dashboard-content-wrapper');
            
            if (loader) loader.style.display = 'none';
            if (contentWrapper) contentWrapper.classList.remove('opacity-0');

        } catch (error) {
            console.error("Failed to update dashboard:", error);
            container.innerHTML = `<div class="p-10 text-center text-red-500"><h2>حدث خطأ أثناء تحميل بيانات لوحة التحكم.</h2><p class="mt-2 text-sm">${error.message}</p></div>`;
        }
    }

    // --- دالة رسم المخطط ---
    function renderSalesChart(monthlyData) {
        const ctx = container.querySelector('#sales-chart')?.getContext('2d');
        if (!ctx) return;
        
        if (window.salesChart instanceof Chart) {
            window.salesChart.destroy();
        }

        const chartData = {
            labels: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
            datasets: [{
                label: 'المبيعات (ر.س)',
                data: monthlyData,
                borderColor: '#a855f7',
                backgroundColor: 'rgba(168, 85, 247, 0.1)',
                borderWidth: 3,
                tension: 0.4,
                fill: true,
            }]
        };

        const chartOptions = {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { color: '#9ca3af' },
                    grid: { color: 'rgba(156, 163, 175, 0.1)' }
                },
                x: {
                    ticks: { color: '#9ca3af' },
                    grid: { display: false }
                }
            }
        };

        window.salesChart = new Chart(ctx, {
            type: 'line',
            data: chartData,
            options: chartOptions,
        });
    }

    // --- بدء التشغيل ---
    updateDashboardData();
}