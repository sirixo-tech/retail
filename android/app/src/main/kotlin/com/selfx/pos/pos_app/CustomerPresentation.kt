package com.selfx.pos.pos_app

import android.app.Presentation
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Display
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.util.Locale

/**
 * Native Android Secondary-Screen Customer Facing Display (CFD) built on
 * [android.app.Presentation] for dual-display Android POS terminals & HDMI monitors.
 *
 * Displays:
 *  - Store brand header, tagline, customer name, and live checkout status badge
 *  - Live scrollable itemised cart list (qty x rate + line total)
 *  - Subtotal, Discount, GST Tax, and prominent Total Payable
 *  - Dynamic UPI QR code (rendered natively via ZXing from real gateway `qrString`)
 *  - Payment Completed / Thank-You confirmation banner with Invoice # and Change Due
 */
class CustomerPresentation(
    outerContext: Context,
    display: Display,
) : Presentation(outerContext, display) {

    private var viewsReady = false
    private var latestPayload: Map<String, Any?> = emptyMap()
    private var lastQrString: String? = null

    private lateinit var storeNameView: TextView
    private lateinit var storeTaglineView: TextView
    private lateinit var statusBadgeView: TextView
    private lateinit var customerBannerView: TextView

    private lateinit var idleContainer: LinearLayout
    private lateinit var itemsScrollView: ScrollView
    private lateinit var itemsContainer: LinearLayout

    private lateinit var subtotalValueView: TextView
    private lateinit var discountRow: LinearLayout
    private lateinit var discountValueView: TextView
    private lateinit var taxRow: LinearLayout
    private lateinit var taxValueView: TextView
    private lateinit var totalLabelView: TextView
    private lateinit var totalValueView: TextView

    private lateinit var qrCard: LinearLayout
    private lateinit var qrImageView: ImageView
    private lateinit var qrCaptionView: TextView

    private lateinit var completedCard: LinearLayout
    private lateinit var completedTitleView: TextView
    private lateinit var completedDetailView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B1120"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setPadding(dp(28), dp(22), dp(28), dp(22))
        }

        // Top Brand Header Bar
        val header = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBox(Color.parseColor("#111C33"), dp(16).toFloat(), Color.parseColor("#1E293B"))
            setPadding(dp(22), dp(16), dp(22), dp(16))
        }

        val brandCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        storeNameView = TextView(context).apply {
            text = "SelfX Retail"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        storeTaglineView = TextView(context).apply {
            text = "Customer Display Terminal"
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        brandCol.addView(storeNameView)
        brandCol.addView(storeTaglineView)

        statusBadgeView = TextView(context).apply {
            text = "WELCOME"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
            background = roundedBox(Color.parseColor("#2563EB"), dp(20).toFloat(), null)
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }

        header.addView(brandCol)
        header.addView(statusBadgeView)
        root.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = dp(18) },
        )

        // Two-Column Body: Left = Item List / Idle Welcome, Right = Total + QR / Thank You
        val body = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }

        // Left Pane (Cart Items)
        val leftPane = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBox(Color.parseColor("#111C33"), dp(16).toFloat(), Color.parseColor("#1E293B"))
            setPadding(dp(20), dp(18), dp(20), dp(18))
            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.MATCH_PARENT,
                1.35f,
            ).apply { rightMargin = dp(18) }
        }

        customerBannerView = TextView(context).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, 0, 0, dp(10))
        }
        leftPane.addView(customerBannerView)

        val colHeader = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, 0, 0, dp(10))
        }
        colHeader.addView(TextView(context).apply {
            text = "ITEM"
            setTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        colHeader.addView(TextView(context).apply {
            text = "AMOUNT"
            setTextColor(Color.parseColor("#64748B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
        })
        leftPane.addView(colHeader)

        idleContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
        idleContainer.addView(TextView(context).apply {
            text = "Welcome!"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        })
        idleContainer.addView(TextView(context).apply {
            text = "Items scanned by the cashier will appear here live."
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(8), dp(16), 0)
        })
        leftPane.addView(idleContainer)

        itemsContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        itemsScrollView = ScrollView(context).apply {
            visibility = View.GONE
            isVerticalScrollBarEnabled = true
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            addView(itemsContainer)
        }
        leftPane.addView(itemsScrollView)

        // Right Pane (Totals + Dynamic QR / Completed Banner)
        val rightPane = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.MATCH_PARENT,
                1f,
            )
        }

        val summaryCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBox(Color.parseColor("#111C33"), dp(16).toFloat(), Color.parseColor("#1E293B"))
            setPadding(dp(22), dp(20), dp(22), dp(20))
        }

        val (subRow, subVal) = createSummaryRow("Subtotal", "₹0.00", Color.parseColor("#CBD5E1"))
        subtotalValueView = subVal
        summaryCard.addView(subRow)

        val (discRow, discVal) = createSummaryRow("Discount", "-₹0.00", Color.parseColor("#34D399"))
        discountRow = discRow
        discountValueView = discVal
        discountRow.visibility = View.GONE
        summaryCard.addView(discountRow)

        val (txRow, txVal) = createSummaryRow("Tax (GST)", "₹0.00", Color.parseColor("#CBD5E1"))
        taxRow = txRow
        taxValueView = txVal
        taxRow.visibility = View.GONE
        summaryCard.addView(taxRow)

        val divider = View(context).apply {
            setBackgroundColor(Color.parseColor("#1E293B"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(1),
            ).apply {
                topMargin = dp(12)
                bottomMargin = dp(14)
            }
        }
        summaryCard.addView(divider)

        totalLabelView = TextView(context).apply {
            text = "TOTAL PAYABLE"
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
        }
        totalValueView = TextView(context).apply {
            text = "₹0.00"
            setTextColor(Color.parseColor("#38BDF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 40f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(4), 0, 0)
        }
        summaryCard.addView(totalLabelView)
        summaryCard.addView(totalValueView)

        rightPane.addView(
            summaryCard,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = dp(16) },
        )

        // Dynamic UPI QR Card
        qrCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            background = roundedBox(Color.WHITE, dp(16).toFloat(), Color.parseColor("#E2E8F0"))
            setPadding(dp(18), dp(18), dp(18), dp(18))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
        qrImageView = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(dp(220), dp(220))
        }
        qrCaptionView = TextView(context).apply {
            text = "Scan UPI QR with any payment app"
            setTextColor(Color.parseColor("#0F172A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, 0)
        }
        qrCard.addView(qrImageView)
        qrCard.addView(qrCaptionView)
        rightPane.addView(qrCard)

        // Payment Completed / Thank-You Card
        completedCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            background = roundedBox(Color.parseColor("#064E3B"), dp(16).toFloat(), Color.parseColor("#10B981"))
            setPadding(dp(22), dp(22), dp(22), dp(22))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
        completedTitleView = TextView(context).apply {
            text = "Payment Successful — Thank You!"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        completedDetailView = TextView(context).apply {
            text = ""
            setTextColor(Color.parseColor("#D1FAE5"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, 0)
        }
        completedCard.addView(completedTitleView)
        completedCard.addView(completedDetailView)
        rightPane.addView(completedCard)

        body.addView(leftPane)
        body.addView(rightPane)
        root.addView(body)

        setContentView(root)
        viewsReady = true
        if (latestPayload.isNotEmpty()) {
            renderPayload(latestPayload)
        }
    }

    fun updatePayload(payload: Map<String, Any?>) {
        latestPayload = payload
        if (viewsReady) {
            renderPayload(payload)
        }
    }

    private fun renderPayload(payload: Map<String, Any?>) {
        val storeName = (payload["storeName"] as? String)?.trim().takeUnless { it.isNullOrEmpty() } ?: "SelfX Retail"
        val tagline = (payload["storeTagline"] as? String)?.trim().takeUnless { it.isNullOrEmpty() } ?: "Customer Display Terminal"
        val customerName = (payload["customerName"] as? String)?.trim()
        val status = ((payload["status"] as? String) ?: "idle").lowercase(Locale.US)
        val paymentMethod = (payload["paymentMethod"] as? String)?.trim()
        val invoiceNumber = (payload["invoiceNumber"] as? String)?.trim()
        val qrString = (payload["qrString"] as? String)?.trim()
        val qrProvider = (payload["qrProvider"] as? String)?.trim()

        val subtotalPaise = toLong(payload["subtotalPaise"])
        val taxPaise = toLong(payload["taxPaise"])
        val discountPaise = toLong(payload["discountPaise"])
        val totalPaise = toLong(payload["totalPaise"])
        val changeDuePaise = toLong(payload["changeDuePaise"])

        storeNameView.text = storeName
        storeTaglineView.text = tagline

        if (!customerName.isNullOrEmpty()) {
            customerBannerView.text = "Customer: $customerName"
            customerBannerView.visibility = View.VISIBLE
        } else {
            customerBannerView.visibility = View.GONE
        }

        val (badgeLabel, badgeColor) = when (status) {
            "scanning" -> "SCANNING ITEMS" to Color.parseColor("#2563EB")
            "payment" -> "AWAITING PAYMENT" to Color.parseColor("#D97706")
            "completed" -> "PAID · THANK YOU" to Color.parseColor("#059669")
            else -> "WELCOME" to Color.parseColor("#334155")
        }
        statusBadgeView.text = badgeLabel
        statusBadgeView.background = roundedBox(badgeColor, dp(20).toFloat(), null)

        // Render items list
        val rawItems = payload["items"] as? List<*> ?: emptyList<Any?>()
        itemsContainer.removeAllViews()
        if (rawItems.isEmpty()) {
            idleContainer.visibility = View.VISIBLE
            itemsScrollView.visibility = View.GONE
        } else {
            idleContainer.visibility = View.GONE
            itemsScrollView.visibility = View.VISIBLE
            for (raw in rawItems) {
                val map = raw as? Map<*, *> ?: continue
                val name = (map["name"]?.toString() ?: "Item").trim()
                val qty = toDouble(map["qty"], 1.0)
                val unitPaise = toLong(map["unitPricePaise"])
                val linePaise = toLong(map["lineTotalPaise"])
                itemsContainer.addView(buildItemRow(name, qty, unitPaise, linePaise))
            }
            itemsScrollView.post { itemsScrollView.fullScroll(View.FOCUS_DOWN) }
        }

        subtotalValueView.text = formatRupees(subtotalPaise)
        if (discountPaise > 0) {
            discountRow.visibility = View.VISIBLE
            discountValueView.text = "-${formatRupees(discountPaise)}"
        } else {
            discountRow.visibility = View.GONE
        }
        if (taxPaise > 0) {
            taxRow.visibility = View.VISIBLE
            taxValueView.text = formatRupees(taxPaise)
        } else {
            taxRow.visibility = View.GONE
        }

        totalLabelView.text = if (status == "completed") "TOTAL PAID" else "TOTAL PAYABLE"
        totalValueView.text = formatRupees(totalPaise)
        totalValueView.setTextColor(
            if (status == "completed") Color.parseColor("#34D399") else Color.parseColor("#38BDF8"),
        )

        // Dynamic UPI QR or Thank-You state
        if (status == "completed") {
            qrCard.visibility = View.GONE
            completedCard.visibility = View.VISIBLE
            completedTitleView.text = "Thank you for shopping!"
            val details = buildString {
                if (!invoiceNumber.isNullOrEmpty()) append("Bill #$invoiceNumber")
                if (!paymentMethod.isNullOrEmpty()) {
                    if (isNotEmpty()) append(" · ")
                    append("Paid via ${paymentMethod.uppercase(Locale.US)}")
                }
                if (changeDuePaise > 0) {
                    if (isNotEmpty()) append("\n")
                    append("Change Due: ${formatRupees(changeDuePaise)}")
                }
            }
            completedDetailView.text = details.ifEmpty { "Please collect your receipt." }
        } else if (!qrString.isNullOrEmpty()) {
            completedCard.visibility = View.GONE
            qrCard.visibility = View.VISIBLE
            if (qrString != lastQrString) {
                lastQrString = qrString
                val bmp = generateQrBitmap(qrString, 420)
                if (bmp != null) {
                    qrImageView.setImageBitmap(bmp)
                }
            }
            val providerLabel = if (!qrProvider.isNullOrEmpty()) " ($qrProvider)" else ""
            qrCaptionView.text = "Scan to pay ${formatRupees(totalPaise)} via UPI$providerLabel"
        } else {
            qrCard.visibility = View.GONE
            completedCard.visibility = View.GONE
        }
    }

    private fun buildItemRow(name: String, qty: Double, unitPaise: Long, linePaise: Long): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(10), 0, dp(10))
        }
        val leftCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        leftCol.addView(TextView(context).apply {
            text = name
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        })
        val qtyStr = if (qty == qty.toLong().toDouble()) "${qty.toLong()}" else String.format(Locale.US, "%.3f", qty)
        leftCol.addView(TextView(context).apply {
            text = "$qtyStr × ${formatRupees(unitPaise)}"
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        })
        val amtView = TextView(context).apply {
            text = formatRupees(linePaise)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(12), 0, 0, 0)
        }
        row.addView(leftCol)
        row.addView(amtView)
        return row
    }

    private fun createSummaryRow(label: String, initialValue: String, valueColor: Int): Pair<LinearLayout, TextView> {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(4), 0, dp(4))
        }
        val lbl = TextView(context).apply {
            text = label
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val value = TextView(context).apply {
            text = initialValue
            setTextColor(valueColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTypeface(typeface, Typeface.BOLD)
        }
        row.addView(lbl)
        row.addView(value)
        return row to value
    }

    private fun generateQrBitmap(content: String, sizePx: Int): Bitmap? {
        return try {
            val hints = mapOf(EncodeHintType.MARGIN to 1)
            val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
            val pixels = IntArray(sizePx * sizePx)
            for (y in 0 until sizePx) {
                val offset = y * sizePx
                for (x in 0 until sizePx) {
                    pixels[offset + x] = if (matrix.get(x, y)) Color.BLACK else Color.WHITE
                }
            }
            Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888).apply {
                setPixels(pixels, 0, sizePx, 0, 0, sizePx, sizePx)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun roundedBox(fillColor: Int, radiusPx: Float, strokeColor: Int?): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(fillColor)
            if (strokeColor != null) {
                setStroke(dp(1), strokeColor)
            }
        }
    }

    private fun formatRupees(paise: Long): String {
        val rupees = paise / 100.0
        return String.format(Locale.US, "₹%.2f", rupees)
    }

    private fun toLong(v: Any?): Long = when (v) {
        is Number -> v.toLong()
        is String -> v.toLongOrNull() ?: 0L
        else -> 0L
    }

    private fun toDouble(v: Any?, fallback: Double): Double = when (v) {
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull() ?: fallback
        else -> fallback
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()
    }
}
