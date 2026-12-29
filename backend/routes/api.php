<?php

use App\Http\Controllers\FinancialReportController;
use App\Http\Controllers\GSTRReportController;
use App\Http\Controllers\InventoryReportController;
use App\Http\Middleware\EnforceApiBusinessModule;
use App\Modules\Ai\Http\Controllers\AiAssistantController;
use App\Modules\Ai\Http\Controllers\AiMediaController;
use App\Modules\Ai\Http\Controllers\AiReportV2Controller;
use App\Modules\Ai\Http\Controllers\ReportAnswerController;
use App\Modules\Audit\Http\Controllers\HealthController;
use App\Modules\Billing\Http\Controllers\BillingController;
use App\Modules\Billing\Http\Controllers\LegalEntityController;
use App\Modules\Billing\Http\Controllers\PaymentLinkController;
use App\Modules\Catalog\Http\Controllers\CatalogController;
use App\Modules\Catalog\Http\Controllers\CatalogOverviewController;
use App\Modules\Catalog\Http\Controllers\RecommendationRuleController;
use App\Modules\Catalog\Http\Controllers\SizeGuideController;
use App\Modules\Customers\Http\Controllers\CustomerController;
use App\Modules\Customers\Http\Controllers\CustomerDeletionRequestController;
use App\Modules\Customers\Http\Controllers\CustomerPortalController;
use App\Modules\Customers\Http\Controllers\ProductReviewController;
use App\Modules\Customers\Http\Controllers\StorefrontCustomerController;
use App\Modules\Fleet\Http\Controllers\FleetController;
use App\Modules\Fleet\Http\Controllers\FleetTelematicsAdminController;
use App\Modules\Fleet\Http\Controllers\FleetTelematicsIngestController;
use App\Modules\Hardware\Http\Controllers\HardwareMarketplaceController;
use App\Modules\Hardware\Http\Controllers\PlatformHardwareController;
use App\Modules\Hrm\Http\Controllers\HrmController;
use App\Modules\Hrm\Http\Controllers\StaffQrController;
use App\Modules\Identity\Http\Controllers\AccountController;
use App\Modules\Identity\Http\Controllers\AttendanceController;
use App\Modules\Identity\Http\Controllers\AuthController;
use App\Modules\Identity\Http\Controllers\ImpersonationController;
use App\Modules\Identity\Http\Controllers\MapsProxyController;
use App\Modules\Identity\Http\Controllers\PortalAuthController;
use App\Modules\Identity\Http\Controllers\StaffController;
use App\Modules\Integrations\Http\Controllers\ChannelMessagingController;
use App\Modules\Integrations\Http\Controllers\InboundIntegrationController;
use App\Modules\Integrations\Http\Controllers\IntegrationController;
use App\Modules\Integrations\Http\Controllers\TryOnPublicController;
use App\Modules\Inventory\Http\Controllers\BarcodeAndScaleController;
use App\Modules\Inventory\Http\Controllers\BatchController;
use App\Modules\Inventory\Http\Controllers\OpeningStockController;
use App\Modules\Inventory\Http\Controllers\OpeningStockImportController;
use App\Modules\Inventory\Http\Controllers\ProcurementPipelineController;
use App\Modules\Inventory\Http\Controllers\ProcurementThreeWayMatchController;
use App\Modules\Inventory\Http\Controllers\PurchaseController;
use App\Modules\Inventory\Http\Controllers\StockAlertController;
use App\Modules\Inventory\Http\Controllers\StoreItemController;
use App\Modules\Inventory\Http\Controllers\SupplierWorkspaceController;
use App\Modules\Inventory\Http\Controllers\TenantCatalogController;
use App\Modules\Inventory\Http\Controllers\TimeSlotController;
use App\Modules\Loyalty\Http\Controllers\LoyaltyController;
use App\Modules\Marketing\Http\Controllers\MarketingController;
use App\Modules\Marketing\Http\Controllers\TenantPushController;
use App\Modules\Notifications\Http\Controllers\NotificationController;
use App\Modules\Orders\Http\Controllers\DeliveryTimeSlotController;
use App\Modules\Orders\Http\Controllers\OrderReturnController;
use App\Modules\Orders\Http\Controllers\ProjectFlowController;
use App\Modules\Orders\Http\Controllers\ProjectOpsController;
use App\Modules\Organizations\Http\Controllers\OrganizationCentralSupplyController;
use App\Modules\Payments\Http\Controllers\GatewayController;
use App\Modules\Payments\Http\Controllers\WebhookController;
use App\Modules\Plans\Http\Controllers\PlanController;
use App\Modules\Platform\Http\Controllers\ApiKeyController;
use App\Modules\Platform\Http\Controllers\LicenseStatusController;
use App\Modules\Platform\Http\Controllers\LocalizationController;
use App\Modules\Platform\Http\Controllers\OpenApiSpecController;
use App\Modules\Platform\Http\Controllers\PlatformAppController;
use App\Modules\Platform\Http\Controllers\PlatformBackupController;
use App\Modules\Platform\Http\Controllers\PlatformGoogleAuthController;
use App\Modules\Platform\Http\Controllers\PlatformModuleController;
use App\Modules\Platform\Http\Controllers\PlatformOrderController;
use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Modules\Platform\Http\Controllers\PlatformQueueController;
use App\Modules\Platform\Http\Controllers\PlatformRoleController;
use App\Modules\Platform\Http\Controllers\WebhookEndpointController;
use App\Modules\Pos\Http\Controllers\DeliveryDeskController;
use App\Modules\Pos\Http\Controllers\EInvoiceController;
use App\Modules\Pos\Http\Controllers\EWayBillController;
use App\Modules\Pos\Http\Controllers\KioskAppController;
use App\Modules\Pos\Http\Controllers\KioskPublicController;
use App\Modules\Pos\Http\Controllers\MaskedCallingController;
use App\Modules\Pos\Http\Controllers\OfflineSalesController;
use App\Modules\Pos\Http\Controllers\PosAppController;
use App\Modules\Pos\Http\Controllers\PosHoldController;
use App\Modules\Pos\Http\Controllers\PosShiftController;
use App\Modules\Pos\Http\Controllers\SaleController;
use App\Modules\Pos\Http\Controllers\StorefrontPublicCatalogController;
use App\Modules\Pos\Http\Controllers\StoreReceiptSettingsController;
use App\Modules\Pos\Http\Controllers\TerminalController;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Printing\Http\Controllers\PrintAgentController;
use App\Modules\Printing\Http\Controllers\PrinterController;
use App\Modules\Printing\Http\Controllers\PrinterPreviewOrderController;
use App\Modules\Printing\Http\Controllers\PrintJobController;
use App\Modules\Printing\Http\Controllers\PrintProfileController;
use App\Modules\Printing\Http\Controllers\TemplateController;
use App\Modules\Promotions\Http\Controllers\CouponController;
use App\Modules\Promotions\Http\Controllers\GiftCardController;
use App\Modules\Promotions\Http\Controllers\PromotionController;
use App\Modules\Realtime\Http\Controllers\RealtimeStreamController;
use App\Modules\Reporting\Http\Controllers\ActivityController;
use App\Modules\Reporting\Http\Controllers\ExpenseController;
use App\Modules\Reporting\Http\Controllers\PosReportController;
use App\Modules\Reporting\Http\Controllers\ReportsV2Controller;
use App\Modules\Reporting\Http\Controllers\SalesReportController;
use App\Modules\Storefront\Http\Controllers\GlobalShopperController;
use App\Modules\Storefront\Http\Controllers\PublicShopController;
use App\Modules\Support\Http\Controllers\SupportTicketController;
use App\Modules\Tenancy\Http\Controllers\BrandAndDomainController;
use App\Modules\Tenancy\Http\Controllers\FranchiseController;
use App\Modules\Tenancy\Http\Controllers\OrganizationBannerController;
use App\Modules\Tenancy\Http\Controllers\OrganizationKioskController;
use App\Modules\Tenancy\Http\Controllers\OrganizationLocationController;
use App\Modules\Tenancy\Http\Controllers\OrganizationReportController;
use App\Modules\Tenancy\Http\Controllers\OrganizationTeamController;
use App\Modules\Tenancy\Http\Controllers\StoreController;
use App\Modules\Tenancy\Http\Controllers\TenantController;
use App\Modules\Tenancy\Http\Controllers\TenantNavigationController;
use App\Modules\Tenancy\Http\Controllers\TenantProfileController;
use App\Modules\Warehouse\Http\Controllers\WarehouseController;
use App\Modules\Warehouse\Http\Controllers\WarehouseLocationController;
use Illuminate\Support\Facades\Route;

Route::get('health', [HealthController::class, 'check']);
Route::get('public/brand', [BrandAndDomainController::class, 'publicBrand']);
Route::get('public/manifest.webmanifest', [BrandAndDomainController::class, 'manifest']);
Route::get('public/domains/allow', [BrandAndDomainController::class, 'allowTlsDomain']);

Route::get('public/stores', [PublicShopController::class, 'index']);
Route::get('public/marketplace/items', [PublicShopController::class, 'marketplaceItems'])->middleware('throttle:60,1');

// Global Multi-Store Shopper Identity & Cross-Store Consumer Hub (Bearer gss_...)
Route::prefix('public/shopper')->group(function (): void {
    Route::post('otp/request', [GlobalShopperController::class, 'requestOtp'])->middleware('throttle:login');
    Route::post('otp/verify', [GlobalShopperController::class, 'verifyOtp'])->middleware('throttle:login');
    Route::get('auth/config', [GlobalShopperController::class, 'authConfig'])->middleware('throttle:60,1');
    Route::post('register', [GlobalShopperController::class, 'register'])->middleware('throttle:login');
    Route::post('login', [GlobalShopperController::class, 'login'])->middleware('throttle:login');
    Route::post('auth/google', [GlobalShopperController::class, 'googleAuth'])->middleware('throttle:login');
    Route::post('auth/apple', [GlobalShopperController::class, 'appleAuth'])->middleware('throttle:login');
    Route::post('logout', [GlobalShopperController::class, 'logout'])->middleware('throttle:30,1');
    Route::get('me', [GlobalShopperController::class, 'me'])->middleware('throttle:60,1');
    Route::put('me', [GlobalShopperController::class, 'updateMe'])->middleware('throttle:30,1');
    Route::get('addresses', [GlobalShopperController::class, 'listAddresses'])->middleware('throttle:60,1');
    Route::post('addresses', [GlobalShopperController::class, 'storeAddress'])->middleware('throttle:30,1');
    Route::put('addresses/{address}', [GlobalShopperController::class, 'updateAddress'])->middleware('throttle:30,1');
    Route::delete('addresses/{address}', [GlobalShopperController::class, 'destroyAddress'])->middleware('throttle:30,1');
    Route::get('orders', [GlobalShopperController::class, 'orders'])->middleware('throttle:60,1');
    Route::get('rewards', [GlobalShopperController::class, 'rewards'])->middleware('throttle:60,1');
    Route::post('push-tokens', [GlobalShopperController::class, 'registerPushToken'])->middleware('throttle:60,1');
    Route::delete('push-tokens', [GlobalShopperController::class, 'unregisterPushToken'])->middleware('throttle:60,1');
    Route::get('deletion-request', [GlobalShopperController::class, 'getDeletionRequest'])->middleware('throttle:60,1');
    Route::post('deletion-request', [GlobalShopperController::class, 'submitDeletionRequest'])->middleware('throttle:20,1');
    Route::delete('deletion-request', [GlobalShopperController::class, 'cancelDeletionRequest'])->middleware('throttle:20,1');
});

// Hardware Vehicle GPS Telematics Ingestion (HMAC-SHA256 ±5m replay guard OR per-device Bearer token)
Route::prefix('telematics/ingest')->middleware('throttle:300,1')->group(function (): void {
    Route::post('traccar', [FleetTelematicsIngestController::class, 'ingestTraccar']);
    Route::match(['get', 'post'], 'osmand', [FleetTelematicsIngestController::class, 'ingestOsmand']);
    Route::post('webhook/{provider}', [FleetTelematicsIngestController::class, 'ingestWebhook']);
});

Route::get('public/stores/{slug}/items', [StorefrontPublicCatalogController::class, 'publicItems']);
Route::get('public/orgs/{slug}/stores', [PublicShopController::class, 'stores']);
Route::get('public/organizations/{slug}', [PublicShopController::class, 'organizationHub']);
Route::get('public/organizations/{slug}/items', [PublicShopController::class, 'organizationItems']);
Route::get('public/i18n/{locale}', [PublicShopController::class, 'strings']);
Route::get('public/pages/{slug}', [PublicShopController::class, 'page']);
Route::get('public/stores/{slug}/sections', [PublicShopController::class, 'sections']);
Route::get('public/auth/methods', [AuthController::class, 'methods']);
Route::get('public/auth-methods', [AuthController::class, 'methods']);
Route::get('public/maps', [AuthController::class, 'maps']);
Route::prefix('public/maps')->middleware('throttle:60,1')->group(function (): void {
    Route::get('autocomplete', [MapsProxyController::class, 'autocomplete']);
    Route::get('place-details', [MapsProxyController::class, 'placeDetails']);
    Route::get('reverse-geocode', [MapsProxyController::class, 'reverseGeocode']);
    Route::get('directions', [MapsProxyController::class, 'directions']);
});
Route::post('auth/phone/request', [AuthController::class, 'requestPhoneOtp'])->middleware('throttle:login');
Route::post('auth/phone/verify', [AuthController::class, 'verifyPhoneOtp'])->middleware('throttle:login');
Route::post('auth/phone/firebase', [AuthController::class, 'firebasePhone'])->middleware('throttle:login');
Route::post('public/stores/{slug}/otp', [PublicShopController::class, 'requestOtp'])->middleware('throttle:login');
Route::post('public/stores/{slug}/auth/request-otp', [PublicShopController::class, 'requestOtp'])->middleware('throttle:login');
Route::post('public/stores/{slug}/otp/verify', [PublicShopController::class, 'verifyOtp'])->middleware('throttle:login');
Route::post('public/stores/{slug}/auth/verify-otp', [PublicShopController::class, 'verifyOtp'])->middleware('throttle:login');
Route::post('public/stores/{slug}/otp/firebase', [PublicShopController::class, 'verifyOtp'])->middleware('throttle:login');
Route::post('public/stores/{slug}/subscribe', [PublicShopController::class, 'subscribe'])->middleware('throttle:20,1');
Route::post('public/stores/{slug}/contact', [PublicShopController::class, 'contactMessage'])->middleware('throttle:20,1');
Route::get('public/stores/{slug}/support/categories', [SupportTicketController::class, 'publicCategories']);
Route::get('public/stores/{slug}/support/tickets', [SupportTicketController::class, 'publicLookup'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/support/tickets', [SupportTicketController::class, 'publicCreate'])->middleware('throttle:20,1');
Route::get('public/stores/{slug}/support/tickets/lookup', [SupportTicketController::class, 'publicLookup'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/support/tickets/{ticketNumber}/messages', [SupportTicketController::class, 'publicReply'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/support/ai', [AiAssistantController::class, 'storefrontSupportAi'])->middleware('throttle:ai-chat');
Route::post('public/stores/{slug}/voice-agent', [AiAssistantController::class, 'storefrontVoiceCommand'])->middleware('throttle:ai-chat');
Route::post('public/stores/{slug}/orders/{order}/returns', [OrderReturnController::class, 'publicRequestReturn'])->middleware(['throttle:20,1', 'idempotent:public.return']);
Route::post('public/stores/{slug}/orders/{order}/feedback', [StorefrontCustomerController::class, 'submitOrderFeedback'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/returns/evidence', [OrderReturnController::class, 'publicUploadEvidence'])->middleware('throttle:20,1');
Route::get('public/stores/{slug}/returns', [OrderReturnController::class, 'publicListReturns'])->middleware('throttle:30,1');
Route::get('public/stores/{slug}', [StorefrontPublicCatalogController::class, 'publicStore']);
Route::get('public/stores/{slug}/coupons', [StorefrontCustomerController::class, 'publicCoupons'])->middleware('throttle:60,1');
Route::get('public/stores/{slug}/promotions', [PromotionController::class, 'publicIndex'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/gift-cards/lookup', [GiftCardController::class, 'publicLookup'])->middleware('throttle:30,1');
Route::get('public/stores/{slug}/products/{item}/reviews', [ProductReviewController::class, 'publicIndex'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/products/{item}/reviews', [ProductReviewController::class, 'publicStore'])->middleware('throttle:20,1');
Route::get('public/stores/{slug}/serviceability', [PublicShopController::class, 'serviceability'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/cart/quote', [StorefrontCustomerController::class, 'quoteCart'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/recommendations', [RecommendationRuleController::class, 'publicResolve'])->middleware('throttle:60,1');
Route::get('public/stores/{slug}/customer/me', [StorefrontCustomerController::class, 'me'])->middleware('throttle:60,1');
Route::get('public/stores/{slug}/customer/loyalty', [StorefrontCustomerController::class, 'loyaltyDetails'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/customer/loyalty/join', [StorefrontCustomerController::class, 'joinLoyalty'])->middleware('throttle:20,1');
Route::put('public/stores/{slug}/customer/profile', [StorefrontCustomerController::class, 'updateProfile'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/customer/logout', [StorefrontCustomerController::class, 'logout'])->middleware('throttle:30,1');
Route::get('public/stores/{slug}/customer/addresses', [StorefrontCustomerController::class, 'listAddresses'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/customer/addresses', [StorefrontCustomerController::class, 'storeAddress'])->middleware('throttle:30,1');
Route::put('public/stores/{slug}/customer/addresses/{id}', [StorefrontCustomerController::class, 'updateAddress'])->middleware('throttle:30,1');
Route::delete('public/stores/{slug}/customer/addresses/{id}', [StorefrontCustomerController::class, 'destroyAddress'])->middleware('throttle:30,1');
Route::get('public/stores/{slug}/customer/orders', [StorefrontCustomerController::class, 'listOrders'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/customer/push-tokens', [StorefrontCustomerController::class, 'registerPushToken'])->middleware('throttle:60,1');
Route::delete('public/stores/{slug}/customer/push-tokens', [StorefrontCustomerController::class, 'unregisterPushToken'])->middleware('throttle:60,1');
Route::get('public/stores/{slug}/customer/deletion-request', [StorefrontCustomerController::class, 'getDeletionRequest'])->middleware('throttle:60,1');
Route::post('public/stores/{slug}/customer/deletion-request', [StorefrontCustomerController::class, 'submitDeletionRequest'])->middleware('throttle:20,1');
Route::delete('public/stores/{slug}/customer/deletion-request', [StorefrontCustomerController::class, 'cancelDeletionRequest'])->middleware('throttle:20,1');
Route::post('public/stores/{slug}/orders/{order}/cancel-payment', [SaleController::class, 'cancelPayment'])->middleware('throttle:20,1');
Route::get('public/m/{token}', [MarketingController::class, 'trackClick'])->middleware('throttle:120,1');
Route::get('public/stores/{slug}/favourites', [StorefrontPublicCatalogController::class, 'favourites'])->middleware('throttle:60,1');
Route::get('public/stores/{slug}/loyalty', [StorefrontPublicCatalogController::class, 'publicLoyalty'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/favourites', [StorefrontPublicCatalogController::class, 'saveFavourite'])->middleware('throttle:30,1');
Route::delete('public/stores/{slug}/favourites/{storeItemId}', [StorefrontPublicCatalogController::class, 'removeFavourite'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/favourites/sync', [StorefrontPublicCatalogController::class, 'syncFavourites'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/ai', [AiAssistantController::class, 'storefrontChat'])->middleware('throttle:ai-chat');
Route::get('public/ai/status', [AiAssistantController::class, 'status'])->middleware('throttle:ai-public-status');
Route::get('public/stores/{slug}/time-slot-restrictions', [TimeSlotController::class, 'currentRestrictions']);
Route::get('public/stores/{slug}/delivery-slots', [DeliveryTimeSlotController::class, 'publicAvailable']);
Route::get('open/items', [ApiKeyController::class, 'items']);
Route::get('public/stores/{slug}/gateways', [GatewayController::class, 'publicIndex']);
Route::get('public/stores/{slug}/orders/{order}/invoice-pdf', [InvoicePdfController::class, 'publicOrderInvoicePdf'])->middleware('throttle:30,1');
Route::post('public/stores/{slug}/tryon/generate', [TryOnPublicController::class, 'generate'])->middleware('throttle:10,1');
Route::post('public/stores/{slug}/checkout', [SaleController::class, 'checkout'])->middleware(['throttle:public-checkout', 'idempotent:public.checkout']);
Route::post('public/orders/track', [SaleController::class, 'track'])->middleware('throttle:30,1');
Route::get('public/orders/{trackingToken}/stream', [RealtimeStreamController::class, 'publicOrderStream'])->middleware('throttle:60,1');
Route::post('public/orders/{order}/substitution', [ProjectFlowController::class, 'substitute'])->middleware('throttle:20,1');
Route::get('public/orders/messages', [DeliveryDeskController::class, 'publicMessages'])->middleware('throttle:30,1');
Route::post('public/orders/messages', [DeliveryDeskController::class, 'publicSend'])->middleware('throttle:20,1');
Route::post('public/orders/{order}/call-driver', [MaskedCallingController::class, 'customerCallDriver'])->middleware('throttle:20,1');
Route::post('webhooks/telephony/{provider}', [MaskedCallingController::class, 'handleWebhook'])->middleware('throttle:webhooks');

// Driver PWA Mobile App Endpoints (Strict Email + Password + Delivery Permission Token Auth)
Route::post('driver-pwa/auth', [DeliveryDeskController::class, 'driverPwaAuth'])->middleware('throttle:login');
Route::post('driver-pwa/logout', [DeliveryDeskController::class, 'driverPwaLogout']);
Route::get('driver-pwa/me', [DeliveryDeskController::class, 'driverPwaMe']);
Route::post('driver-pwa/token/refresh', [DeliveryDeskController::class, 'driverPwaRefreshToken']);
Route::get('driver-pwa/feed', [DeliveryDeskController::class, 'driverPwaFeed']);
Route::get('driver-pwa/ledger', [DeliveryDeskController::class, 'driverPwaLedger']);
Route::get('driver-pwa/trips', [DeliveryDeskController::class, 'driverPwaTrips']);
Route::post('driver-pwa/trips/{trip}/stops/{stop}/status', [DeliveryDeskController::class, 'driverPwaTripStopStatus']);
Route::post('driver-pwa/directions', [DeliveryDeskController::class, 'driverPwaDirections']);
Route::post('driver-pwa/availability', [DeliveryDeskController::class, 'driverPwaAvailability']);
Route::post('driver-pwa/location', [DeliveryDeskController::class, 'driverPwaLocation']);
Route::post('driver-pwa/orders/{order}/accept', [DeliveryDeskController::class, 'driverPwaAccept']);
Route::post('driver-pwa/orders/{order}/status', [DeliveryDeskController::class, 'driverPwaStatus']);
Route::post('driver-pwa/orders/{order}/proof-photo', [DeliveryDeskController::class, 'driverPwaProofPhoto']);
Route::put('driver-pwa/settings', [DeliveryDeskController::class, 'driverPwaUpdateSettings']);
Route::get('driver-pwa/orders/{order}/messages', [DeliveryDeskController::class, 'driverPwaMessages']);
Route::post('driver-pwa/orders/{order}/messages', [DeliveryDeskController::class, 'driverPwaReply']);
Route::post('driver-pwa/orders/{order}/call-customer', [MaskedCallingController::class, 'driverCallCustomer'])->middleware('throttle:20,1');
Route::post('driver-pwa/push-tokens', [DeliveryDeskController::class, 'driverPwaRegisterPushToken']);
Route::delete('driver-pwa/push-tokens', [DeliveryDeskController::class, 'driverPwaUnregisterPushToken']);
Route::get('public/orders/{order}/payment-status', [SaleController::class, 'paymentStatus'])->middleware('throttle:40,1');
Route::post('public/orders/{order}/verify-payment', [SaleController::class, 'verifyPayment'])->middleware(['throttle:40,1', 'idempotent:public.order.pay']);

// Unified Mobile OTP & Portal Auth Config Routes (Strictly 2 login methods: email_password & mobile_otp)
Route::post('public/portals/otp/request', [PortalAuthController::class, 'requestOtp'])->middleware('throttle:login');
Route::post('public/portals/otp/verify', [PortalAuthController::class, 'verifyOtp'])->middleware('throttle:login');
Route::get('public/portals/auth-config', [PortalAuthController::class, 'publicPortalAuthConfig']);
Route::post('public/driver-app/availability', [PortalAuthController::class, 'toggleDriverAvailability']);

// Store-Specific Staff QR Check-In & Self-Service Hub (Gated strictly by valid stores.staff_qr_token)
Route::get('staff-qr/{qrToken}/info', [StaffQrController::class, 'storeInfo']);
Route::post('staff-qr/{qrToken}/login', [StaffQrController::class, 'login'])->middleware('throttle:login');
Route::post('staff-qr/{qrToken}/otp/request', [StaffQrController::class, 'requestOtp'])->middleware('throttle:login');
Route::post('staff-qr/{qrToken}/otp/verify', [StaffQrController::class, 'verifyOtp'])->middleware('throttle:login');
Route::post('staff-qr/{qrToken}/logout', [StaffQrController::class, 'logout']);
Route::get('staff-qr/{qrToken}/hub', [StaffQrController::class, 'hub']);
Route::post('staff-qr/{qrToken}/attendance/in', [StaffQrController::class, 'punchIn']);
Route::post('staff-qr/{qrToken}/attendance/out', [StaffQrController::class, 'punchOut']);
Route::post('staff-qr/{qrToken}/leave-requests', [StaffQrController::class, 'applyLeave']);
Route::post('staff-qr/{qrToken}/leave-requests/{leaveRequest}/cancel', [StaffQrController::class, 'cancelLeave']);
Route::get('staff-qr/{qrToken}/payrolls/{payroll}', [StaffQrController::class, 'payslip']);

// Isolated Walk-In & Online Customer Self-Service Portal Routes (Email+Password & Mobile+OTP, X-Customer-Portal-Token)
Route::post('customer-portal/login', [CustomerPortalController::class, 'loginWithPassword'])->middleware('throttle:login');
Route::post('customer-portal/request-otp', [CustomerPortalController::class, 'requestOtp'])->middleware('throttle:login');
Route::post('customer-portal/verify-otp', [CustomerPortalController::class, 'verifyOtp'])->middleware('throttle:login');
Route::post('customer-portal/logout', [CustomerPortalController::class, 'logout']);
Route::post('customer-portal/switch-account', [CustomerPortalController::class, 'switchTenant']);
Route::get('customer-portal/dashboard', [CustomerPortalController::class, 'dashboard']);
Route::get('customer-portal/invoices/{sale}/receipt', [CustomerPortalController::class, 'invoiceReceipt']);
Route::post('customer-portal/orders/{order}/return', [CustomerPortalController::class, 'requestOrderReturn'])->middleware('idempotent:order.return');
Route::post('customer-portal/support/tickets', [CustomerPortalController::class, 'createSupportTicket']);
Route::post('customer-portal/support/tickets/{ticket}/reply', [CustomerPortalController::class, 'replySupportTicket']);
Route::get('customer-portal/loyalty', [CustomerPortalController::class, 'loyalty']);
Route::get('customer-portal/addresses', [CustomerPortalController::class, 'listAddresses']);
Route::post('customer-portal/addresses', [CustomerPortalController::class, 'storeAddress']);
Route::delete('customer-portal/addresses/{address}', [CustomerPortalController::class, 'deleteAddress']);
Route::get('customer-portal/deletion-request', [CustomerPortalController::class, 'getDeletionRequest']);
Route::post('customer-portal/deletion-request', [CustomerPortalController::class, 'submitDeletionRequest']);
Route::delete('customer-portal/deletion-request', [CustomerPortalController::class, 'cancelDeletionRequest']);
Route::put('customer-portal/profile', [CustomerPortalController::class, 'updateProfile']);
Route::get('public/orders/customer', [SaleController::class, 'customerOrders']);
Route::post('public/orders/scan-pickup', [KioskPublicController::class, 'scanPickupQr']);
// W4.5 (D12 + Q7): Legacy Kiosk PWA routes removed — replaced by paired Flutter Kiosk App Sanctum API
Route::post('public/kiosk-pairings/claim', [KioskAppController::class, 'claimPairing'])->middleware('throttle:login');
// Unified Kiosk Pairing (Store Kiosk + Organization Hub Kiosk same screen)
Route::post('public/kiosk-unified/session', [KioskAppController::class, 'unifiedSession'])->middleware('throttle:30,1');
Route::post('public/kiosk-unified/poll', [KioskAppController::class, 'unifiedPoll'])->middleware('throttle:90,1');
Route::post('public/kiosk-unified/claim', [KioskAppController::class, 'unifiedClaim'])->middleware('throttle:login');
// Hub Kiosk Reversed Pairing (Device displays 6-digit code -> Org Admin enters code -> Device polls once)
Route::post('public/org-kiosk-pairings', [OrganizationKioskController::class, 'requestPairingCode'])->middleware('throttle:20,1');
Route::post('public/org-kiosk-pairings/{code}/poll', [OrganizationKioskController::class, 'pollPairing'])->middleware('throttle:60,1');

// Authenticated Hub Kiosk Device Runtime Endpoints (Bearer orgksk_... device token)
Route::get('org-kiosk/bootstrap', [OrganizationKioskController::class, 'kioskBootstrap'])->middleware('throttle:60,1');
Route::get('org-kiosk/stores', [OrganizationKioskController::class, 'kioskStores'])->middleware('throttle:60,1');
Route::get('org-kiosk/stores/{store}/bootstrap', [OrganizationKioskController::class, 'kioskStoreBootstrap'])->middleware('throttle:60,1');
Route::post('org-kiosk/stores/{store}/coupons/validate', [OrganizationKioskController::class, 'kioskStoreValidateCoupon'])->middleware('throttle:60,1');
Route::post('org-kiosk/stores/{store}/cart/quote', [OrganizationKioskController::class, 'kioskStoreQuoteCart'])->middleware('throttle:60,1');
Route::post('org-kiosk/stores/{store}/payment-qr', [OrganizationKioskController::class, 'kioskStorePaymentQr'])->middleware('throttle:60,1');
Route::get('org-kiosk/stores/{store}/payment-status', [OrganizationKioskController::class, 'kioskStorePaymentStatus'])->middleware('throttle:60,1');
Route::post('org-kiosk/stores/{store}/orders', [OrganizationKioskController::class, 'kioskStoreOrder'])->middleware(['throttle:60,1', 'idempotent:org_kiosk.order']);
Route::post('org-kiosk/heartbeat', [OrganizationKioskController::class, 'kioskHeartbeat'])->middleware('throttle:60,1');
Route::post('org-kiosk/token/refresh', [OrganizationKioskController::class, 'kioskRefreshToken'])->middleware('throttle:30,1');
Route::post('org-kiosk/unpair', [OrganizationKioskController::class, 'unpairFromDevice'])->middleware('throttle:30,1');
Route::post('org-kiosk/verify-pin', [OrganizationKioskController::class, 'kioskVerifyPin'])->middleware('throttle:20,1');
Route::prefix('kiosk')->middleware(['auth', 'entitlement:module.kiosk'])->group(function (): void {
    Route::get('bootstrap', [KioskAppController::class, 'bootstrap']);
    Route::get('catalog', [KioskAppController::class, 'catalog']);
    Route::post('coupons/validate', [KioskAppController::class, 'validateCoupon']);
    Route::post('cart/quote', [KioskAppController::class, 'quoteCart']);
    Route::post('token/refresh', [KioskAppController::class, 'refreshToken']);
    Route::post('orders', [KioskAppController::class, 'createOrder'])->middleware('idempotent:kiosk.order');
    Route::post('orders/{order}/payment-qr', [KioskAppController::class, 'paymentQr']);
    Route::get('orders/{order}/payment-status', [KioskAppController::class, 'paymentStatus']);
    Route::post('orders/{order}/reprint', [KioskAppController::class, 'reprint']);
    Route::post('admin/verify-pin', [KioskAppController::class, 'verifyAdminPin'])->middleware('throttle:login');
    Route::get('admin/dashboard', [KioskAppController::class, 'adminDashboard']);
    Route::get('admin/orders', [KioskAppController::class, 'adminOrders']);
    Route::get('admin/day-end-report', [KioskAppController::class, 'adminDayEndReport']);
    Route::post('admin/ordering-status', [KioskAppController::class, 'adminOrderingStatus'])->middleware('throttle:login');
    Route::post('admin/item-availability', [KioskAppController::class, 'adminItemAvailability'])->middleware('throttle:login');
    Route::post('heartbeat', [KioskAppController::class, 'heartbeat']);
    Route::post('unpair', [KioskAppController::class, 'unpairFromDevice']);
    Route::post('admin/visibility', [KioskAppController::class, 'updateVisibility'])->middleware('throttle:login');
    Route::post('admin/settings', [KioskAppController::class, 'updateSettings'])->middleware('throttle:login');
});
// W5.4 (D13): Autonomous Print Agent v2 endpoints (authenticated by hashed printers.device_token_hash)
Route::prefix('agent')->group(function (): void {
    Route::post('claim-handoff', [PrintAgentController::class, 'claimHandoff'])->middleware('throttle:20,1');
    Route::post('print-jobs/poll', [PrintAgentController::class, 'poll']);
    Route::post('print-jobs/{job}/ack', [PrintAgentController::class, 'ack']);
    Route::post('heartbeat', [PrintAgentController::class, 'heartbeat']);
});
Route::get('public/fashion-store/bootstrap', [KioskPublicController::class, 'publicFashionStoreBootstrap']);
Route::post('public/catalog/webhooks/{provider}/{action}', [CatalogController::class, 'webhook'])->middleware('throttle:webhooks');
Route::post('public/integrations/woocommerce/{store}', [InboundIntegrationController::class, 'woocommerce'])->middleware('throttle:webhooks');
Route::post('public/integrations/shopify/{store}', [InboundIntegrationController::class, 'shopify'])->middleware('throttle:webhooks');
Route::get('public/integrations/whatsapp/{tenant}/webhook', [ChannelMessagingController::class, 'whatsappVerify']);
Route::post('public/integrations/whatsapp/{tenant}/webhook', [ChannelMessagingController::class, 'whatsappWebhook'])->middleware('throttle:webhooks');
Route::post('public/integrations/email/{tenant}/bounce', [ChannelMessagingController::class, 'emailBounce'])->middleware('throttle:webhooks');
Route::post('public/webhooks/billing/{provider}', [BillingController::class, 'saasWebhook'])->middleware('throttle:webhooks');
Route::post('public/webhooks/{provider}', [WebhookController::class, 'store'])->middleware('throttle:webhooks');
if (app()->environment(['local', 'testing'])) {
    Route::post('public/payments/{payment}/capture', [WebhookController::class, 'testCapture']);
}
// Canonical RESTful terminal pairing routes (W3.2) + POS native token claim & direct login
Route::post('public/terminal-pairings', [TerminalController::class, 'publicGeneratePairCode'])->middleware('throttle:login');
Route::post('public/terminal-pairings/claim', [TerminalController::class, 'publicClaimPairToken'])->middleware('throttle:login');
Route::get('public/terminal-pairings/{code}', [TerminalController::class, 'publicCheckPairStatusByCode'])->middleware('throttle:60,1');
Route::post('public/pos/token-login', [PosAppController::class, 'tokenLogin'])->middleware('throttle:login');
Route::post('public/pos/register-tenant', [PosAppController::class, 'registerTenant'])->middleware(['throttle:login', 'deployment.saas']);
Route::post('public/pos/phone/request', [PosAppController::class, 'requestPhoneOtp'])->middleware('throttle:login');
Route::post('public/pos/phone/verify', [PosAppController::class, 'verifyPhoneOtp'])->middleware('throttle:login');
Route::get('public/asset/{path}', [PosAppController::class, 'publicAsset'])->where('path', '.*')->middleware('throttle:120,1');
Route::post('public/terminals/generate-pair-code', [TerminalController::class, 'publicGeneratePairCode'])->middleware(['throttle:login', 'deprecated:/api/v1/public/terminal-pairings']);
Route::get('public/terminals/check-pair-status', [TerminalController::class, 'publicCheckPairStatus'])->middleware(['throttle:60,1', 'deprecated:/api/v1/public/terminal-pairings/{code}']);

Route::post('auth/platform/login', [AuthController::class, 'platformLogin'])->middleware('throttle:login');
Route::get('public/auth/google-config', [PlatformGoogleAuthController::class, 'publicConfig']);
Route::post('auth/google/verify', [PlatformGoogleAuthController::class, 'verify'])->middleware('throttle:login');
Route::post('auth/platform/two-factor/challenge', [AuthController::class, 'challenge'])->middleware('throttle:login');
Route::post('auth/staff/two-factor/challenge', [AuthController::class, 'challenge'])->middleware('throttle:login');
Route::post('auth/staff/login', [AuthController::class, 'staffLogin'])->middleware('throttle:login');
Route::post('auth/forgot-password', [AuthController::class, 'forgotPassword'])->middleware('throttle:login');
Route::post('auth/reset-password', [AuthController::class, 'resetPassword'])->middleware('throttle:login');
Route::post('franchise-portal/login', [FranchiseController::class, 'portalLogin'])->middleware('throttle:login');
Route::post('franchise-portal/logout', [FranchiseController::class, 'portalLogout']);
Route::get('franchise-portal/dashboard', [FranchiseController::class, 'portalDashboard']);
Route::post('franchise-portal/payments/{paymentId}/initiate', [FranchiseController::class, 'initiatePortalPayment']);
Route::post('franchise-portal/payments/{paymentId}/complete', [FranchiseController::class, 'completePortalPayment']);
Route::post('franchise-portal/maintenance', [FranchiseController::class, 'createPortalMaintenance']);
Route::put('franchise-portal/profile', [FranchiseController::class, 'updatePortalProfile']);
Route::post('franchise-portal/stock-adjustments', [FranchiseController::class, 'adjustPortalStock'])->middleware('idempotent:franchise.stock_adjust');
Route::post('franchise-portal/stock-adjust', [FranchiseController::class, 'adjustPortalStock'])->middleware(['idempotent:franchise.stock_adjust', 'deprecated:/api/v1/franchise-portal/stock-adjustments']);
Route::post('auth/register-tenant', [AuthController::class, 'registerTenant'])->middleware(['throttle:login', 'deployment.saas']);
Route::post('auth/email/verify', [AuthController::class, 'verifySignupEmail'])->middleware(['throttle:login', 'deployment.saas']);
Route::post('auth/impersonation/accept', [ImpersonationController::class, 'accept'])->middleware(['auth', 'throttle:login']);

Route::get('platform/plans', [PlanController::class, 'index'])->middleware('deployment.saas');
Route::get('public/landing-cms', [BillingController::class, 'publicLandingCms']);
Route::get('public/localization', [LocalizationController::class, 'publicCatalog']);
Route::get('public/payment-links/{token}', [PaymentLinkController::class, 'publicShow'])->middleware('throttle:60,1');
Route::post('public/payment-links/{token}/initiate', [PaymentLinkController::class, 'publicInitiate'])->middleware(['throttle:30,1', 'idempotent:billing.payment_link_initiate']);
Route::post('public/payment-links/{token}/confirm', [PaymentLinkController::class, 'publicConfirm'])->middleware(['throttle:30,1', 'idempotent:billing.payment_link_confirm']);
Route::post('public/payment-links/{token}/submit-utr', [PaymentLinkController::class, 'publicSubmitUtr'])->middleware(['throttle:20,1', 'idempotent:billing.payment_link_utr']);

Route::middleware('auth')->group(function () {
    Route::post('auth/logout', [AuthController::class, 'logout']);
    Route::post('auth/platform/logout', [AuthController::class, 'logout']);
    Route::post('auth/staff/logout', [AuthController::class, 'logout']);
    Route::post('auth/logout-everywhere', [AuthController::class, 'logoutEverywhere']);
    Route::get('auth/tokens', [AuthController::class, 'listTokens']);
    Route::post('auth/tokens', [AuthController::class, 'issueToken']);
    Route::post('auth/tokens/refresh', [AuthController::class, 'refreshToken']);
    Route::delete('auth/tokens/{tokenId}', [AuthController::class, 'revokeToken']);
    Route::post('auth/password', [AuthController::class, 'updatePassword']);
    Route::put('auth/account', [AccountController::class, 'update']);
    Route::post('auth/two-factor/begin', [AccountController::class, 'beginTwoFactor']);
    Route::post('auth/two-factor/confirm', [AccountController::class, 'confirmTwoFactor']);
    Route::post('auth/two-factor/disable', [AccountController::class, 'disableTwoFactor']);
    Route::post('auth/account/disable', [AccountController::class, 'destroy']);
    Route::post('auth/logo', [AccountController::class, 'uploadLogo']);
    Route::post('auth/impersonation/stop', [ImpersonationController::class, 'stop']);
    Route::post('push/tokens', [PlatformPushController::class, 'registerToken']);
    Route::delete('push/tokens', [PlatformPushController::class, 'unregisterToken']);

    Route::middleware('password.changed')->group(function () {
        Route::get('auth/me', [AuthController::class, 'me']);
        Route::post('auth/staff/password/change', [AuthController::class, 'changePassword']);
        Route::put('auth/context', [AuthController::class, 'switchStore']);
        Route::post('auth/switch-store', [AuthController::class, 'switchStore'])->middleware('deprecated:/api/v1/auth/context');
        Route::post('auth/select-branch', [AuthController::class, 'switchStore'])->middleware('deprecated:/api/v1/auth/context');
        Route::post('auth/select-terminal', [AuthController::class, 'selectTerminal']);
    });
});

Route::middleware(['auth', 'password.changed', 'kind:platform'])->group(function () {
    Route::get('auth/platform/me', [AuthController::class, 'me']);

    // Tenants & Organizations (SaaS multi-tenant only — disabled in APP_DEPLOYMENT_MODE=licensed)
    Route::middleware('deployment.saas')->group(function (): void {
        Route::get('platform/tenants', [TenantController::class, 'index'])->middleware('platform.perm:tenants.view,tenants.manage,organizations.view,organizations.manage');
        Route::post('platform/tenants', [TenantController::class, 'store'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::get('platform/tenants/{tenant}', [TenantController::class, 'show'])->middleware('platform.perm:tenants.view,tenants.manage,organizations.view,organizations.manage');
        Route::match(['put', 'patch'], 'platform/tenants/{tenant}', [TenantController::class, 'update'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::delete('platform/tenants/{tenant}', [TenantController::class, 'destroy'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::get('platform/tenants/{tenant}/provision', [TenantController::class, 'provision'])->middleware('platform.perm:tenants.view,tenants.manage');
        Route::post('platform/tenants/{tenant}/provision/retry', [TenantController::class, 'retry'])->middleware('platform.perm:tenants.manage');
        Route::post('platform/tenants/{tenant}/suspend', [TenantController::class, 'suspend'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/reactivate', [TenantController::class, 'reactivate'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/test-db', [TenantController::class, 'testDb'])->middleware('platform.perm:tenants.view,tenants.manage,system.backups');
        Route::post('platform/tenants/{tenant}/admin-action', [TenantController::class, 'adminAction'])->middleware('platform.perm:tenants.manage');
        Route::post('platform/tenants/{tenant}/change-plan', [TenantController::class, 'changePlan'])->middleware('platform.perm:tenants.manage,organizations.manage,billing.manage,plans.manage');
        Route::post('platform/tenants/{tenant}/logo', [TenantController::class, 'uploadLogo'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/record-payment', [TenantController::class, 'recordPayment'])->middleware('platform.perm:billing.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/owner-credentials', [TenantController::class, 'updateOwnerCredentials'])->middleware('platform.perm:tenants.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/billing-action', [TenantController::class, 'billingAction'])->middleware('platform.perm:billing.manage,organizations.manage,tenants.manage');
        Route::post('platform/tenants/{tenant}/link-tenant', [TenantController::class, 'linkTenant'])->middleware('platform.perm:organizations.manage');
        Route::post('platform/tenants/{tenant}/unlink-tenant/{memberTenant}', [TenantController::class, 'unlinkTenant'])->middleware('platform.perm:organizations.manage');
        Route::get('platform/tenants/{tenant}/available-tenants', [TenantController::class, 'availableTenants'])->middleware('platform.perm:organizations.view,organizations.manage');
        Route::put('platform/tenants/{tenant}/features', [TenantController::class, 'override'])->middleware('platform.perm:plans.manage,tenants.manage,organizations.manage');
        Route::post('platform/tenants/{tenant}/impersonate', [ImpersonationController::class, 'start'])->middleware('platform.perm:tenants.impersonate,organizations.manage');
    });

    // Global Product Catalogue
    Route::get('platform/catalog/products', [CatalogController::class, 'index'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/products', [CatalogController::class, 'store'])->middleware('platform.perm:catalog.manage');
    Route::match(['put', 'patch'], 'platform/catalog/products/{product}', [CatalogController::class, 'update'])->middleware('platform.perm:catalog.manage');
    Route::delete('platform/catalog/products/{product}', [CatalogController::class, 'destroy'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/products/bulk-publish', [CatalogController::class, 'bulkPublish'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/products/{product}/publish', [CatalogController::class, 'publish'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/products/{product}/rollback', [CatalogController::class, 'rollback'])->middleware('platform.perm:catalog.manage');
    Route::get('platform/catalog/categories', [CatalogController::class, 'categories'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/categories', [CatalogController::class, 'storeCategory'])->middleware('platform.perm:catalog.manage');
    Route::get('platform/catalog/brands', [CatalogController::class, 'brands'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/brands', [CatalogController::class, 'storeBrand'])->middleware('platform.perm:catalog.manage');
    Route::get('platform/catalog/tax-classes', [CatalogController::class, 'taxClasses'])->middleware('platform.perm:catalog.manage');
    Route::get('platform/catalog/sources', [CatalogController::class, 'sources'])->middleware('platform.perm:catalog.manage');
    Route::match(['post', 'patch', 'put'], 'platform/catalog/sources/{provider}', [CatalogController::class, 'updateSource'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/sources/{provider}/pull', [CatalogController::class, 'pullSource'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/sources/{provider}/ingest', [CatalogController::class, 'pullSource'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/sources/{provider}/test', [CatalogController::class, 'testSource'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/sources/{provider}/lookup', [CatalogController::class, 'lookupSource'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/imports', [CatalogController::class, 'import'])->middleware('platform.perm:catalog.manage');
    Route::post('platform/catalog/import', [CatalogController::class, 'import'])->middleware('platform.perm:catalog.manage');
    Route::get('platform/catalog/imports', [CatalogController::class, 'importBatches'])->middleware('platform.perm:catalog.manage');

    // Subscriptions, Billing, Plans & Gateways (SaaS multi-tenant billing — disabled in licensed mode)
    Route::middleware('deployment.saas')->group(function (): void {
        Route::get('platform/subscriptions', [BillingController::class, 'platformIndex'])->middleware('platform.perm:billing.view,billing.manage,plans.view');
        Route::post('platform/subscriptions/{subscription}/cancel', [BillingController::class, 'cancelSubscription'])->middleware('platform.perm:billing.manage');
        Route::get('platform/payments-overview', [BillingController::class, 'platformOverview'])->middleware('platform.perm:billing.view,billing.manage');
        Route::get('platform/payment-links', [PaymentLinkController::class, 'index'])->middleware('platform.perm:billing.view,billing.manage');
        Route::post('platform/payment-links', [PaymentLinkController::class, 'store'])->middleware('platform.perm:billing.manage');
        Route::get('platform/payment-links/{paymentLink}', [PaymentLinkController::class, 'show'])->middleware('platform.perm:billing.view,billing.manage');
        Route::post('platform/payment-links/{paymentLink}/send-email', [PaymentLinkController::class, 'sendEmail'])->middleware('platform.perm:billing.manage');
        Route::post('platform/payment-links/{paymentLink}/cancel', [PaymentLinkController::class, 'cancel'])->middleware('platform.perm:billing.manage');
        Route::post('platform/payment-links/{paymentLink}/mark-paid', [PaymentLinkController::class, 'markPaid'])->middleware('platform.perm:billing.manage');
        Route::post('platform/utrs/{utr}/approve', [BillingController::class, 'approveUtr'])->middleware('platform.perm:billing.manage');
        Route::post('platform/utrs/{utr}/reject', [BillingController::class, 'rejectUtr'])->middleware('platform.perm:billing.manage');
        Route::get('platform/invoices/{invoice}', [BillingController::class, 'showPlatformInvoice'])->middleware('platform.perm:billing.view,billing.manage');
        Route::post('platform/invoices/{invoice}/mark-paid', [BillingController::class, 'markInvoicePaid'])->middleware('platform.perm:billing.manage');
        Route::post('platform/invoices/{invoice}/void', [BillingController::class, 'voidInvoice'])->middleware('platform.perm:billing.manage');
        Route::post('platform/invoices/{invoice}/refund', [BillingController::class, 'refundInvoice'])->middleware(['platform.perm:billing.manage', 'idempotent:platform.invoice_refund']);
        Route::get('platform/invoices/{invoice}/pdf', [LegalEntityController::class, 'platformPdf'])->middleware('platform.perm:billing.view,billing.manage');
        Route::post('platform/plans', [PlanController::class, 'store'])->middleware('platform.perm:plans.manage');
        Route::match(['put', 'patch'], 'platform/plans/{code}', [PlanController::class, 'update'])->middleware('platform.perm:plans.manage');
        Route::put('platform/plans/{code}/features', [PlanController::class, 'updateFeature'])->middleware('platform.perm:plans.manage');
    });
    Route::post('platform/gateways/{provider}/test', [BillingController::class, 'testPlatformGateway'])->middleware('platform.perm:gateways.manage,settings.manage');

    // W7.2: Licensed Edition License & White-Label Brand Controls (active in BOTH saas & licensed modes)
    Route::get('platform/license', [LicenseStatusController::class, 'show'])->middleware('platform.perm:settings.view,settings.manage');
    Route::put('platform/license', [LicenseStatusController::class, 'update'])->middleware('platform.perm:settings.manage');
    Route::put('platform/brand', [LicenseStatusController::class, 'updateBrand'])->middleware('platform.perm:settings.manage');

    // Settings, Channels, Legal Entity & Landing CMS
    Route::get('platform/logs', [BillingController::class, 'platformLogs'])->middleware('platform.perm:logs.view,support.view');
    Route::get('platform/settings', [BillingController::class, 'platformSettings'])->middleware('platform.perm:settings.view,settings.manage,gateways.manage');
    Route::put('platform/settings', [BillingController::class, 'updatePlatformSettings'])->middleware('platform.perm:settings.manage,gateways.manage');
    Route::put('platform/landing-cms', [BillingController::class, 'updateLandingCms'])->middleware('platform.perm:settings.manage');
    Route::post('platform/mail/test', [BillingController::class, 'testMail'])->middleware('platform.perm:settings.manage');
    Route::post('platform/email-templates/test', [BillingController::class, 'testEmailTemplate'])->middleware('platform.perm:settings.manage');
    Route::post('platform/sms/test', [BillingController::class, 'testSms'])->middleware('platform.perm:settings.manage');
    Route::post('platform/whatsapp/test', [BillingController::class, 'testWhatsapp'])->middleware('platform.perm:settings.manage');
    Route::post('platform/storage/scan', [BillingController::class, 'scanStorage'])->middleware('platform.perm:system.backups,settings.manage');
    Route::post('platform/storage/purge', [BillingController::class, 'purgeStorage'])->middleware('platform.perm:system.backups');
    Route::post('platform/branding/upload', [BillingController::class, 'uploadBrandingAsset'])->middleware('platform.perm:settings.manage');
    Route::get('platform/legal-entity', [LegalEntityController::class, 'show'])->middleware('platform.perm:settings.view,settings.manage,billing.view');
    Route::put('platform/legal-entity', [LegalEntityController::class, 'update'])->middleware('platform.perm:settings.manage,billing.manage');

    // Currencies & Languages Localization System
    Route::get('platform/currencies', [LocalizationController::class, 'indexCurrencies'])->middleware('platform.perm:settings.view,settings.manage');
    Route::post('platform/currencies', [LocalizationController::class, 'storeCurrency'])->middleware('platform.perm:settings.manage');
    Route::put('platform/currencies/{currency}', [LocalizationController::class, 'updateCurrency'])->middleware('platform.perm:settings.manage');
    Route::delete('platform/currencies/{currency}', [LocalizationController::class, 'destroyCurrency'])->middleware('platform.perm:settings.manage');
    Route::get('platform/languages', [LocalizationController::class, 'indexLanguages'])->middleware('platform.perm:settings.view,settings.manage');
    Route::post('platform/languages', [LocalizationController::class, 'storeLanguage'])->middleware('platform.perm:settings.manage');
    Route::put('platform/languages/{language}', [LocalizationController::class, 'updateLanguage'])->middleware('platform.perm:settings.manage');
    Route::delete('platform/languages/{language}', [LocalizationController::class, 'destroyLanguage'])->middleware('platform.perm:settings.manage');

    // Platform Staff & Roles
    Route::get('platform/admins', [StaffController::class, 'platformAdmins'])->middleware('platform.perm:staff.view,staff.manage');
    Route::post('platform/admins', [StaffController::class, 'storePlatformAdmin'])->middleware('platform.perm:staff.manage');
    Route::match(['put', 'patch'], 'platform/admins/{admin}', [StaffController::class, 'updatePlatformAdmin'])->middleware('platform.perm:staff.manage');
    Route::delete('platform/admins/{admin}', [StaffController::class, 'destroyPlatformAdmin'])->middleware('platform.perm:staff.manage');

    Route::get('platform/permissions', [PlatformRoleController::class, 'catalog'])->middleware('platform.perm:roles.view,roles.manage,staff.manage');
    Route::get('platform/roles', [PlatformRoleController::class, 'index'])->middleware('platform.perm:roles.view,roles.manage,staff.manage');
    Route::post('platform/roles', [PlatformRoleController::class, 'store'])->middleware('platform.perm:roles.manage');
    Route::get('platform/roles/{id}', [PlatformRoleController::class, 'show'])->middleware('platform.perm:roles.view,roles.manage');
    Route::match(['put', 'patch'], 'platform/roles/{id}', [PlatformRoleController::class, 'update'])->middleware('platform.perm:roles.manage');
    Route::delete('platform/roles/{id}', [PlatformRoleController::class, 'destroy'])->middleware('platform.perm:roles.manage');

    // Cross-tenant read-only Orders & POS Sales browser (audited, PII-masked by default; no delete endpoint)
    Route::get('platform/orders', [PlatformOrderController::class, 'index'])->middleware('platform.perm:orders.view');
    Route::get('platform/orders/export', [PlatformOrderController::class, 'export'])->middleware('platform.perm:orders.view');
    Route::get('platform/orders/{source}/{id}', [PlatformOrderController::class, 'show'])->middleware('platform.perm:orders.view');
    Route::post('platform/orders/{source}/{id}/reveal-pii', [PlatformOrderController::class, 'revealPii'])->middleware('platform.perm:orders.reveal_pii');

    // A11: Super Admin Google Login configuration
    Route::get('platform/google-auth', [PlatformGoogleAuthController::class, 'show'])->middleware('platform.perm:settings.view,settings.manage');
    Route::put('platform/google-auth', [PlatformGoogleAuthController::class, 'update'])->middleware('platform.perm:settings.manage');
    Route::get('platform/docs/openapi.json', [OpenApiSpecController::class, 'spec'])->middleware('platform.perm:settings.view,settings.manage');
    Route::get('platform/docs/guides', [OpenApiSpecController::class, 'guides'])->middleware('platform.perm:settings.view,settings.manage');

    // AI Settings & Admin Assistant
    Route::put('platform/ai', [ReportAnswerController::class, 'kill'])->middleware('platform.perm:settings.manage');
    Route::get('platform/ai/settings', [AiAssistantController::class, 'platformSettings'])->middleware('platform.perm:settings.view,settings.manage');
    Route::put('platform/ai/settings', [AiAssistantController::class, 'updatePlatformSettings'])->middleware('platform.perm:settings.manage');
    Route::post('platform/ai/models', [AiAssistantController::class, 'discoverModels'])->middleware(['platform.perm:settings.view,settings.manage', 'throttle:ai-platform']);
    Route::get('platform/ai/usage', [AiAssistantController::class, 'usageStats'])->middleware('platform.perm:settings.view,settings.manage,logs.view');
    Route::post('platform/ai/test', [AiAssistantController::class, 'testConnection'])->middleware(['platform.perm:settings.manage', 'throttle:ai-platform']);
    Route::post('platform/ai/chat', [AiAssistantController::class, 'platformAdminChat'])->middleware(['platform.perm:settings.view,settings.manage,support.view', 'throttle:ai-platform']);
    Route::post('platform/pages', [ReportAnswerController::class, 'storePage'])->middleware('platform.perm:settings.manage');

    // Health, Apps & Updates
    Route::get('platform/health', [HealthController::class, 'ready'])->middleware('platform.perm:support.view,logs.view,system.backups,settings.view');
    Route::get('platform/apps', [PlatformAppController::class, 'index'])->middleware('platform.perm:apps.view,apps.manage');
    Route::post('platform/apps', [PlatformAppController::class, 'store'])->middleware('platform.perm:apps.manage');
    Route::match(['put', 'patch'], 'platform/apps/{id}', [PlatformAppController::class, 'update'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/{id}/toggle', [PlatformAppController::class, 'toggle'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/{id}/upload', [PlatformAppController::class, 'uploadInstaller'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/{id}/upload/init', [PlatformAppController::class, 'uploadInit'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/{id}/upload/chunk', [PlatformAppController::class, 'uploadChunk'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/{id}/upload/complete', [PlatformAppController::class, 'uploadComplete'])->middleware('platform.perm:apps.manage');
    Route::delete('platform/apps/{id}/upload/{uploadId}', [PlatformAppController::class, 'uploadAbort'])->middleware('platform.perm:apps.manage');
    Route::delete('platform/apps/{id}', [PlatformAppController::class, 'destroy'])->middleware('platform.perm:apps.manage');
    Route::post('platform/apps/restore-defaults', [PlatformAppController::class, 'restoreDefaults'])->middleware('platform.perm:apps.manage');

    // Platform Database Backup & Restore Automation
    Route::get('platform/backups', [PlatformBackupController::class, 'index'])->middleware('platform.perm:system.backups');
    Route::post('platform/backups', [PlatformBackupController::class, 'store'])->middleware('platform.perm:system.backups');
    Route::get('platform/backups/schedule', [PlatformBackupController::class, 'schedule'])->middleware('platform.perm:system.backups');
    Route::put('platform/backups/schedule', [PlatformBackupController::class, 'updateSchedule'])->middleware('platform.perm:system.backups');
    Route::get('platform/backups/download/{filename}', [PlatformBackupController::class, 'download'])->middleware('platform.perm:system.backups');
    Route::post('platform/backups/restore', [PlatformBackupController::class, 'restore'])->middleware('platform.perm:system.backups');
    Route::post('platform/backups/{filename}/verify', [PlatformBackupController::class, 'verify'])->middleware('platform.perm:system.backups');
    Route::delete('platform/backups/{filename}', [PlatformBackupController::class, 'destroy'])->middleware('platform.perm:system.backups');

    // Background Job Queue Architecture & Monitoring
    Route::get('platform/queue-status', [PlatformQueueController::class, 'status'])->middleware('platform.perm:system.backups,logs.view');
    Route::post('platform/queue/retry-all', [PlatformQueueController::class, 'retryAll'])->middleware('platform.perm:system.backups');
    Route::post('platform/queue/flush', [PlatformQueueController::class, 'flush'])->middleware('platform.perm:system.backups');
    Route::post('platform/queue/failed/{uuid}/retry', [PlatformQueueController::class, 'retryOne'])->middleware('platform.perm:system.backups');
    Route::delete('platform/queue/failed/{uuid}', [PlatformQueueController::class, 'forgetOne'])->middleware('platform.perm:system.backups');

    // SelfX Hardware Catalog & Tenant Orders Management (SuperAdmin)
    Route::get('platform/hardware', [PlatformHardwareController::class, 'index'])->middleware('platform.perm:settings.view,settings.manage,apps.view');
    Route::post('platform/hardware', [PlatformHardwareController::class, 'store'])->middleware('platform.perm:settings.manage');
    Route::match(['put', 'patch'], 'platform/hardware/{id}', [PlatformHardwareController::class, 'update'])->middleware('platform.perm:settings.manage');
    Route::delete('platform/hardware/{id}', [PlatformHardwareController::class, 'destroy'])->middleware('platform.perm:settings.manage');
    Route::get('platform/hardware/orders', [PlatformHardwareController::class, 'orders'])->middleware('platform.perm:settings.view,settings.manage,billing.view');
    Route::put('platform/hardware/orders/{id}/status', [PlatformHardwareController::class, 'updateOrderStatus'])->middleware('platform.perm:settings.manage,billing.manage');

    // Platform Push Notifications Integration (SuperAdmin)
    Route::get('platform/push-notifications', [PlatformPushController::class, 'show'])->middleware('platform.perm:push.manage,settings.view');
    Route::put('platform/push-notifications', [PlatformPushController::class, 'update'])->middleware('platform.perm:push.manage');
    Route::post('platform/push-notifications/test', [PlatformPushController::class, 'test'])->middleware('platform.perm:push.manage');
    Route::get('platform/push-notifications/campaigns', [PlatformPushController::class, 'campaigns'])->middleware('platform.perm:push.manage,settings.view');
    Route::post('platform/push-notifications/campaigns', [PlatformPushController::class, 'sendCampaign'])->middleware('platform.perm:push.manage');

    // Platform Business Modules Governance (Global + Per-Tenant)
    Route::get('platform/modules', [PlatformModuleController::class, 'index'])->middleware('platform.perm:modules.manage,settings.view');
    Route::put('platform/modules/global', [PlatformModuleController::class, 'updateGlobal'])->middleware('platform.perm:modules.manage');
    Route::get('platform/tenants/{tenant}/modules', [PlatformModuleController::class, 'tenantModules'])->middleware('platform.perm:modules.manage,tenants.view');
    Route::put('platform/tenants/{tenant}/modules', [PlatformModuleController::class, 'updateTenantModules'])->middleware('platform.perm:modules.manage');

    // Platform Granular Features Governance (Global + Per-Tenant)
    Route::get('platform/features', [PlatformModuleController::class, 'featuresIndex'])->middleware('platform.perm:modules.manage,settings.view');
    Route::put('platform/features/global', [PlatformModuleController::class, 'updateGlobalFeatures'])->middleware('platform.perm:modules.manage');
    Route::get('platform/tenants/{tenant}/business-features', [PlatformModuleController::class, 'tenantFeatures'])->middleware('platform.perm:modules.manage,tenants.view');
    Route::put('platform/tenants/{tenant}/business-features', [PlatformModuleController::class, 'updateTenantFeatures'])->middleware('platform.perm:modules.manage');

    // Super Admin Support Queue (Direct Tenant Tickets & Escalated Customer Tickets)
    Route::get('platform/support/tickets', [SupportTicketController::class, 'platformIndex'])->middleware('platform.perm:support.view,support.manage');
    Route::get('platform/support/tickets/{ticketId}', [SupportTicketController::class, 'platformShow'])->middleware('platform.perm:support.view,support.manage');
    Route::post('platform/support/tickets/{ticketId}/reply', [SupportTicketController::class, 'platformReply'])->middleware('platform.perm:support.manage');
    Route::patch('platform/support/tickets/{ticketId}', [SupportTicketController::class, 'platformUpdate'])->middleware('platform.perm:support.manage');
    Route::post('platform/support/ai-assist', [AiAssistantController::class, 'platformSupportAssist'])->middleware(['platform.perm:support.manage', 'throttle:ai-platform']);
});

Route::get('public/apps', [PlatformAppController::class, 'publicIndex'])->middleware('throttle:api');
Route::get('public/apps/check-update', [PlatformAppController::class, 'checkUpdate'])->middleware('throttle:api');
// Public OpenAPI spec leak removed (W3.2): full spec requires Super Admin auth at GET /api/v1/platform/docs/openapi.json
// Note: EnforceTenantContext already runs in the `web` middleware group (bootstrap/app.php).

Route::middleware(['auth', 'password.changed', 'kind:staff', 'throttle:api', EnforceApiBusinessModule::class])->group(function () {
    Route::get('auth/staff/me', [AuthController::class, 'me']);
    Route::get('tenant/navigation-layout', [TenantNavigationController::class, 'show']);
    Route::put('tenant/navigation-layout', [TenantNavigationController::class, 'update'])->middleware('perm:settings.manage');
    Route::post('tenant/navigation-layout/reset', [TenantNavigationController::class, 'reset'])->middleware('perm:settings.manage');
    Route::get('tenant/operating-profile', [TenantProfileController::class, 'show'])->middleware('perm:settings.manage');
    Route::patch('tenant/operating-profile', [TenantProfileController::class, 'update'])->middleware('perm:settings.manage');
    // W7.1 + Organization Suite: Unified Domains (Subfolder / Subdomain / Custom Domain) & White-Label Brand
    Route::get('tenant/domains', [BrandAndDomainController::class, 'showCustomDomain'])->middleware('perm:settings.view,settings.manage');
    Route::put('tenant/domains', [BrandAndDomainController::class, 'updateDomains'])->middleware('perm:settings.manage');
    Route::get('tenant/custom-domain', [BrandAndDomainController::class, 'showCustomDomain'])->middleware('perm:settings.view,settings.manage');
    Route::put('tenant/custom-domain', [BrandAndDomainController::class, 'updateCustomDomain'])->middleware('perm:settings.manage');
    Route::post('tenant/custom-domain/verify', [BrandAndDomainController::class, 'verifyCustomDomain'])->middleware('perm:settings.manage');
    Route::put('tenant/brand', [BrandAndDomainController::class, 'updateTenantBrand'])->middleware('perm:settings.manage');
    Route::get('tenant/supplier-notifications', [TenantProfileController::class, 'supplierNotifications'])->middleware('perm:settings.view,settings.manage,purchases.view');
    Route::patch('tenant/supplier-notifications', [TenantProfileController::class, 'updateSupplierNotifications'])->middleware('perm:settings.manage');
    Route::post('tenant/email/test', [TenantProfileController::class, 'testSupplierEmail'])->middleware('perm:settings.manage');

    Route::middleware('module:organization')->group(function () {
        Route::middleware('entitlement:module.multi_store')->group(function () {
            Route::get('organization/overview', [TenantController::class, 'organizationOverview'])->middleware('perm:settings.view,settings.manage,reports.view');
            Route::get('organization/settings', [TenantController::class, 'organizationSettings'])->middleware('perm:settings.view,settings.manage');
            Route::put('organization/settings', [TenantController::class, 'updateOrganizationSettings'])->middleware('perm:settings.manage');
            Route::get('organization/members', [TenantController::class, 'organizationMembers'])->middleware('perm:settings.view,settings.manage,branches.manage');
            Route::post('organization/members', [TenantController::class, 'storeOrganizationMember'])->middleware('perm:settings.manage,branches.manage');
            Route::get('organization/members/{memberTenant}', [TenantController::class, 'showOrganizationMember'])->middleware('perm:settings.view,settings.manage,branches.manage');
            Route::put('organization/members/{memberTenant}', [TenantController::class, 'updateOrganizationMember'])->middleware('perm:settings.manage');
            Route::put('organization/members/{memberTenant}/price-locks', [TenantController::class, 'updateOrganizationMemberPriceLocks'])->middleware('perm:settings.manage,catalog.manage');
            Route::post('organization/members/{memberTenant}/impersonate', [TenantController::class, 'impersonateOrganizationMember'])->middleware('perm:settings.manage');
            Route::put('organization/areas', [TenantController::class, 'saveOrganizationAreas'])->middleware('perm:settings.manage');

            // Organization Hierarchical Locations Tree
            Route::get('organization/locations', [OrganizationLocationController::class, 'index'])->middleware('perm:settings.view,settings.manage,branches.manage');
            Route::post('organization/locations', [OrganizationLocationController::class, 'store'])->middleware('perm:settings.manage,branches.manage');
            Route::put('organization/locations/{locationId}', [OrganizationLocationController::class, 'update'])->middleware('perm:settings.manage,branches.manage');
            Route::delete('organization/locations/{locationId}', [OrganizationLocationController::class, 'destroy'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/locations/reorder', [OrganizationLocationController::class, 'reorder'])->middleware('perm:settings.manage,branches.manage');

            // Organization Promo Banners & Media Upload
            Route::get('organization/banners', [OrganizationBannerController::class, 'index'])->middleware('perm:settings.view,settings.manage,storefront.manage');
            Route::post('organization/banners', [OrganizationBannerController::class, 'store'])->middleware('perm:settings.manage,storefront.manage');
            Route::put('organization/banners/{bannerId}', [OrganizationBannerController::class, 'update'])->middleware('perm:settings.manage,storefront.manage');
            Route::delete('organization/banners/{bannerId}', [OrganizationBannerController::class, 'destroy'])->middleware('perm:settings.manage,storefront.manage');
            Route::post('organization/banners/reorder', [OrganizationBannerController::class, 'reorder'])->middleware('perm:settings.manage,storefront.manage');
            Route::post('organization/media', [OrganizationBannerController::class, 'uploadMedia'])->middleware('perm:settings.manage,storefront.manage');

            // Organization Hub Kiosks & Idle Promo Slideshow (Q1 Option B)
            Route::get('organization/kiosks', [OrganizationKioskController::class, 'index'])->middleware('perm:settings.view,settings.manage,branches.manage');
            Route::post('organization/kiosks', [OrganizationKioskController::class, 'store'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/kiosks/slides', [OrganizationKioskController::class, 'addSlide'])->middleware('perm:settings.manage,storefront.manage');
            Route::delete('organization/kiosks/slides/{slideId}', [OrganizationKioskController::class, 'deleteSlide'])->middleware('perm:settings.manage,storefront.manage');
            Route::put('organization/kiosks/slideshow', [OrganizationKioskController::class, 'updateSlideshow'])->middleware('perm:settings.manage,storefront.manage');
            Route::put('organization/kiosks/theme', [OrganizationKioskController::class, 'updateTheme'])->middleware('perm:settings.manage,storefront.manage');
            Route::get('organization/kiosks/{kioskId}/health', [OrganizationKioskController::class, 'health'])->middleware('perm:settings.view,settings.manage,branches.manage');
            Route::put('organization/kiosks/{kioskId}', [OrganizationKioskController::class, 'update'])->middleware('perm:settings.manage,branches.manage');
            Route::delete('organization/kiosks/{kioskId}', [OrganizationKioskController::class, 'destroy'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/kiosks/{kioskId}/pair', [OrganizationKioskController::class, 'pairDeviceByCode'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/kiosks/{kioskId}/unpair', [OrganizationKioskController::class, 'unpairDevice'])->middleware('perm:settings.manage,branches.manage');

            // Organization Cross-Store Reports (6 Sections)
            Route::get('organization/reports/{section}', [OrganizationReportController::class, 'show'])->middleware('perm:reports.view,settings.view,settings.manage');

            // Organization HQ Team & Governance Roles
            Route::get('organization/team', [OrganizationTeamController::class, 'index'])->middleware('perm:settings.view,settings.manage,staff.view,staff.manage');
            Route::post('organization/team', [OrganizationTeamController::class, 'store'])->middleware('perm:settings.manage,staff.manage');
            Route::put('organization/team/{staffId}', [OrganizationTeamController::class, 'update'])->middleware('perm:settings.manage,staff.manage');
            Route::delete('organization/team/{staffId}', [OrganizationTeamController::class, 'destroy'])->middleware('perm:settings.manage,staff.manage');

            // Organization Central Warehouse, Departments, Inventory, Opt-In Enrollment & Indents (Phase 1A & 1B)
            Route::get('organization/central-supply/overview', [OrganizationCentralSupplyController::class, 'overview'])->middleware('perm:settings.view,settings.manage,branches.manage,warehouse.manage,inventory.view');
            Route::put('organization/central-supply/toggle', [OrganizationCentralSupplyController::class, 'toggleEnabled'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/central-supply/warehouses', [OrganizationCentralSupplyController::class, 'storeWarehouse'])->middleware('perm:settings.manage,branches.manage');
            Route::put('organization/central-supply/warehouses/{whId}', [OrganizationCentralSupplyController::class, 'updateWarehouse'])->middleware('perm:settings.manage,branches.manage');
            Route::delete('organization/central-supply/warehouses/{whId}', [OrganizationCentralSupplyController::class, 'destroyWarehouse'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/central-supply/warehouses/{whId}/departments', [OrganizationCentralSupplyController::class, 'storeDepartment'])->middleware('perm:settings.manage,branches.manage');
            Route::delete('organization/central-supply/warehouses/{whId}/departments/{deptId}', [OrganizationCentralSupplyController::class, 'destroyDepartment'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/central-supply/catalog', [OrganizationCentralSupplyController::class, 'storeCatalogItem'])->middleware('perm:settings.manage,branches.manage,catalog.manage');
            Route::put('organization/central-supply/enrollments', [OrganizationCentralSupplyController::class, 'saveEnrollment'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/central-supply/indents', [OrganizationCentralSupplyController::class, 'createIndentAsOrg'])->middleware('perm:settings.manage,branches.manage');
            Route::post('organization/central-supply/indents/{indentId}/transition', [OrganizationCentralSupplyController::class, 'transitionIndent'])->middleware('perm:settings.manage,branches.manage');
        });

        // Enrolled Member Store Organization Central Supply Endpoints (Visible only when enrolled!)
        Route::get('store/org-supply', [OrganizationCentralSupplyController::class, 'memberSupplyOverview'])->middleware('perm:inventory.view,inventory.transfer,warehouse.manage,purchases.view');
        Route::post('store/org-supply/indents', [OrganizationCentralSupplyController::class, 'memberCreateIndent'])->middleware('perm:inventory.transfer,warehouse.manage,purchases.manage');
        Route::post('store/org-supply/indents/{indentId}/receive', [OrganizationCentralSupplyController::class, 'memberReceiveIndent'])->middleware('perm:inventory.transfer,warehouse.manage,purchases.manage');
    });
    Route::get('catalog/products', [CatalogController::class, 'index'])->middleware('perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view');
    Route::get('catalog/barcode/{code}', [CatalogController::class, 'barcode'])->where('code', '.*')->middleware('perm:catalog.view,catalog.manage,pos.sell');
    Route::get('catalog/categories', [CatalogController::class, 'categories'])->middleware('perm:catalog.view,catalog.manage,storefront.manage');
    // Branches / Locations Management
    Route::get('stores', [StoreController::class, 'index']);
    Route::get('transfer-destinations', [StoreController::class, 'transferDestinations'])->middleware('perm:inventory.view,inventory.transfer,warehouse.manage');
    Route::post('stores', [StoreController::class, 'store'])->middleware('perm:branches.manage,settings.manage');
    Route::get('stores/{store}', [StoreController::class, 'show']);
    Route::put('stores/{store}', [StoreController::class, 'update'])->middleware('perm:branches.manage,settings.manage');
    Route::delete('stores/{store}', [StoreController::class, 'destroy'])->middleware('perm:branches.manage,settings.manage,warehouse.delete');
    Route::post('stores/{storeId}/restore', [StoreController::class, 'restore'])->middleware('perm:branches.manage,settings.manage');
    Route::post('stores/{store}/switch', [StoreController::class, 'switch']);
    Route::get('stores/{store}/staff-qr', [StaffQrController::class, 'showStoreQr'])->middleware('perm:hrm.view,hrm.manage,staff.manage');
    Route::post('stores/{store}/staff-qr/rotate', [StaffQrController::class, 'rotateStoreQr'])->middleware('perm:hrm.manage,staff.manage');
    Route::put('stores/{store}/staff-qr', [StaffQrController::class, 'updateStoreQr'])->middleware('perm:hrm.manage,staff.manage');
    Route::get('approvals/location-deletions', [StoreController::class, 'deletionApprovals'])->middleware('perm:warehouse.approve_delete,branches.manage,settings.manage');
    Route::post('approvals/location-deletions/{approvalId}/decide', [StoreController::class, 'decideDeletionApproval'])->middleware('perm:warehouse.approve_delete,settings.manage');

    // Unified Opening Stock (single source of truth for Add/Edit Product + /products/opening)
    Route::middleware('module:inventory')->group(function () {
        Route::get('inventory/opening-stock', [OpeningStockController::class, 'index'])->middleware('perm:inventory.opening_stock,opening_stock.import,inventory.view,inventory.adjust,catalog.manage');
        Route::post('inventory/opening-stock', [OpeningStockController::class, 'store'])->middleware(['perm:inventory.opening_stock,opening_stock.import,inventory.adjust,catalog.manage', 'idempotent:inventory.opening_stock']);
        // Tenant-wide immutable Stock Movements ledger
        Route::get('inventory/movements', [StoreItemController::class, 'allMovements'])->middleware('perm:inventory.view,inventory.adjust,warehouse.manage,reports.view');
        Route::get('inventory/movements/{movement}', [StoreItemController::class, 'showMovement'])->middleware('perm:inventory.view,inventory.adjust,warehouse.manage,reports.view');
        // W4.1 (D3): Stocky-style Opening Stock Excel Import (dry-run preview, commit, error report, compensating reversal)
        Route::get('opening-stock/imports', [OpeningStockImportController::class, 'index'])->middleware('perm:opening_stock.import,inventory.opening_stock,inventory.view');
        Route::get('opening-stock/imports/example', [OpeningStockImportController::class, 'example'])->middleware('perm:opening_stock.import,inventory.opening_stock');
        Route::post('opening-stock/imports/preview', [OpeningStockImportController::class, 'preview'])->middleware('perm:opening_stock.import,inventory.opening_stock');
        Route::get('opening-stock/imports/{importId}', [OpeningStockImportController::class, 'show'])->middleware('perm:opening_stock.import,inventory.opening_stock,inventory.view');
        Route::get('opening-stock/imports/{importId}/errors.xlsx', [OpeningStockImportController::class, 'errorReport'])->middleware('perm:opening_stock.import,inventory.opening_stock');
        Route::post('opening-stock/imports/{importId}/commit', [OpeningStockImportController::class, 'commit'])->middleware(['perm:opening_stock.import,inventory.opening_stock', 'idempotent:opening_stock.import_commit']);
        Route::post('opening-stock/imports/{importId}/reverse', [OpeningStockImportController::class, 'reverse'])->middleware(['perm:opening_stock.import,inventory.opening_stock', 'idempotent:opening_stock.import_reverse']);
    });

    // POS Offline Sales Management
    Route::middleware('module:pos')->group(function () {
        Route::get('pos/offline-sales', [OfflineSalesController::class, 'index'])->middleware('perm:pos.offline_sales.view,pos.offline_sales.manage,pos.sell,reports.view');
        Route::post('pos/offline-sales/{offlineSale}/retry', [OfflineSalesController::class, 'retry'])->middleware('perm:pos.offline_sales.manage,pos.sell');
        Route::post('pos/offline-sales/{offlineSale}/discard', [OfflineSalesController::class, 'discard'])->middleware('perm:pos.offline_sales.manage,pos.void');
    });

    // Franchise Management & Store Owner Controls
    Route::middleware('module:franchise')->group(function () {
        Route::post('franchises/stop-impersonation', [FranchiseController::class, 'stopImpersonation']);
        Route::middleware('entitlement:module.franchise')->group(function () {
            Route::get('franchises/overview', [FranchiseController::class, 'overview'])->middleware('perm:branches.manage,settings.manage');
            Route::get('franchises/plans', [FranchiseController::class, 'plans'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/plans', [FranchiseController::class, 'storePlan'])->middleware('perm:branches.manage,settings.manage');
            Route::put('franchises/plans/{planId}', [FranchiseController::class, 'updatePlan'])->middleware('perm:branches.manage,settings.manage');
            Route::delete('franchises/plans/{planId}', [FranchiseController::class, 'destroyPlan'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/enroll', [FranchiseController::class, 'enroll'])->middleware('perm:branches.manage,settings.manage');
            Route::get('franchises/{franchiseId}', [FranchiseController::class, 'show'])->middleware('perm:branches.manage,settings.manage');
            Route::put('franchises/{franchiseId}', [FranchiseController::class, 'update'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/{franchiseId}/payments', [FranchiseController::class, 'createPayment'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/{franchiseId}/payments/{paymentId}/mark-paid', [FranchiseController::class, 'markPaymentPaid'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/{franchiseId}/maintenance', [FranchiseController::class, 'createMaintenance'])->middleware('perm:branches.manage,settings.manage');
            Route::put('franchises/{franchiseId}/maintenance/{ticketId}', [FranchiseController::class, 'updateMaintenance'])->middleware('perm:branches.manage,settings.manage');
            Route::post('franchises/{franchiseId}/impersonate', [FranchiseController::class, 'impersonate'])->middleware('perm:branches.manage,settings.manage');
        });
    });

    // Marketing Suite Routes (Tenant)
    Route::middleware(['module:marketing', 'entitlement:module.marketing'])->group(function () {
        Route::get('marketing/overview', [MarketingController::class, 'dashboard'])->middleware('perm:marketing.manage');
        Route::get('marketing/analytics', [MarketingController::class, 'analytics'])->middleware('perm:marketing.manage,reports.view');
        Route::get('marketing/campaigns', [MarketingController::class, 'campaigns'])->middleware('perm:marketing.manage');
        Route::post('marketing/campaigns', [MarketingController::class, 'storeCampaign'])->middleware('perm:marketing.manage');
        Route::put('marketing/campaigns/{id}', [MarketingController::class, 'updateCampaign'])->middleware('perm:marketing.manage');
        Route::delete('marketing/campaigns/{id}', [MarketingController::class, 'deleteCampaign'])->middleware('perm:marketing.manage');
        Route::post('marketing/campaigns/{id}/dispatch', [MarketingController::class, 'dispatchCampaign'])->middleware('perm:marketing.manage');
        Route::get('marketing/campaigns/{id}/recipients', [MarketingController::class, 'campaignRecipients'])->middleware('perm:marketing.manage');
        Route::post('marketing/campaigns/test-send', [MarketingController::class, 'testSend'])->middleware('perm:marketing.manage');
        Route::get('marketing/segments', [MarketingController::class, 'segments'])->middleware('perm:marketing.manage');
        Route::post('marketing/segments', [MarketingController::class, 'storeSegment'])->middleware('perm:marketing.manage');
        Route::put('marketing/segments/{id}', [MarketingController::class, 'updateSegment'])->middleware('perm:marketing.manage');
        Route::delete('marketing/segments/{id}', [MarketingController::class, 'deleteSegment'])->middleware('perm:marketing.manage');
        Route::get('marketing/segments/{id}/preview', [MarketingController::class, 'previewSegment'])->middleware('perm:marketing.manage');
        Route::get('marketing/templates', [MarketingController::class, 'templates'])->middleware('perm:marketing.manage');
        Route::post('marketing/templates', [MarketingController::class, 'storeTemplate'])->middleware('perm:marketing.manage');
        Route::put('marketing/templates/{id}', [MarketingController::class, 'updateTemplate'])->middleware('perm:marketing.manage');
        Route::delete('marketing/templates/{id}', [MarketingController::class, 'deleteTemplate'])->middleware('perm:marketing.manage');
        Route::get('marketing/automations', [MarketingController::class, 'automations'])->middleware('perm:marketing.manage');
        Route::put('marketing/automations/{triggerKey}', [MarketingController::class, 'updateAutomation'])->middleware('perm:marketing.manage');
        Route::post('marketing/automations/run', [MarketingController::class, 'runAutomations'])->middleware('perm:marketing.manage');
        Route::get('marketing/settings', [MarketingController::class, 'settings'])->middleware('perm:marketing.manage');
        Route::put('marketing/settings', [MarketingController::class, 'updateSettings'])->middleware('perm:marketing.manage');
        Route::post('marketing/settings/test-connection', [MarketingController::class, 'testConnection'])->middleware('perm:marketing.manage');
    });

    // Tenant Admin Push Notification Broadcast API (FCM HTTP v1)
    Route::get('marketing/push/stats', [TenantPushController::class, 'stats'])->middleware('perm:marketing.manage,notifications.manage,settings.manage');
    Route::get('marketing/push/campaigns', [TenantPushController::class, 'campaigns'])->middleware('perm:marketing.manage,notifications.manage,settings.manage');
    Route::post('marketing/push/campaigns', [TenantPushController::class, 'sendCampaign'])->middleware('perm:marketing.manage,notifications.manage,settings.manage');

    // Dedicated Loyalty Suite Routes (Tenant — Online Store & POS Rewards)
    Route::middleware(['module:loyalty', 'entitlement:module.loyalty'])->group(function () {
        Route::get('loyalty/overview', [LoyaltyController::class, 'overview'])->middleware('perm:loyalty.manage,customers.view,reports.view,storefront.manage');
        Route::get('loyalty/members', [LoyaltyController::class, 'members'])->middleware('perm:loyalty.manage,customers.view,reports.view,storefront.manage');
        Route::get('loyalty/ledger', [LoyaltyController::class, 'ledger'])->middleware('perm:loyalty.manage,customers.view,reports.view,storefront.manage');
        Route::get('loyalty/reports', [LoyaltyController::class, 'reports'])->middleware('perm:loyalty.manage,reports.view,storefront.manage');
        Route::post('loyalty/adjust', [LoyaltyController::class, 'adjust'])->middleware('perm:loyalty.manage');
        Route::put('loyalty/program', [LoyaltyController::class, 'updateProgram'])->middleware('perm:loyalty.manage,settings.manage,storefront.manage');
    });

    // SelfX Hardware Marketplace & Rental Hub (Tenant)
    Route::middleware('module:hardware_store')->group(function () {
        Route::get('tenant/hardware', [HardwareMarketplaceController::class, 'index'])->middleware('perm:hardware.manage');
        Route::get('tenant/hardware/my-devices', [HardwareMarketplaceController::class, 'myDevices'])->middleware('perm:hardware.manage');
        Route::post('tenant/hardware/checkout', [HardwareMarketplaceController::class, 'checkout'])->middleware('perm:hardware.manage');
        Route::post('tenant/hardware/confirm', [HardwareMarketplaceController::class, 'confirmCheckout'])->middleware('perm:hardware.manage');
        Route::post('tenant/hardware/demo', [HardwareMarketplaceController::class, 'bookDemo'])->middleware('perm:hardware.manage');
        Route::post('tenant/hardware/rma', [HardwareMarketplaceController::class, 'submitRma'])->middleware('perm:hardware.manage');
        Route::get('tenant/hardware/{id}', [HardwareMarketplaceController::class, 'show'])->whereUuid('id')->middleware('perm:hardware.manage');
    });

    // POS & Kiosk Terminals, PINs & Settings
    Route::middleware('module:pos,kiosks,devices')->group(function () {
        Route::get('stores/{store}/terminals', [TerminalController::class, 'index'])->middleware('perm:devices.terminals,pos.sell,pos.shift,orders.view,catalog.view,reports.view,settings.printer,settings.manage');
        Route::post('stores/{store}/terminals', [TerminalController::class, 'store'])->middleware('perm:devices.terminals,settings.manage');
        Route::get('stores/{store}/terminals/{terminal}/health', [TerminalController::class, 'health'])->middleware('perm:devices.terminals,pos.sell,pos.shift,orders.view,reports.view,settings.manage');
        Route::put('stores/{store}/terminals/{terminal}', [TerminalController::class, 'update'])->middleware('perm:devices.terminals,settings.manage');
        Route::delete('stores/{store}/terminals/{terminal}', [TerminalController::class, 'destroy'])->middleware('perm:devices.terminals,settings.manage');
        Route::post('stores/{store}/terminals/{terminal}/pair', [TerminalController::class, 'pair'])->middleware('perm:devices.terminals,settings.manage');
        Route::post('stores/{store}/terminals/{terminal}/unpair', [TerminalController::class, 'unpair'])->middleware('perm:devices.terminals,settings.manage');
        Route::post('stores/{store}/terminals/{terminal}/pin', [TerminalController::class, 'setPin'])->middleware('perm:devices.terminals,settings.manage');
        Route::post('stores/{store}/terminals/{terminal}/verify-pin', [TerminalController::class, 'verifyPin'])->middleware('perm:devices.terminals,pos.sell,settings.manage');
    });
    Route::middleware(['module:kiosks', 'entitlement:module.kiosk'])->group(function () {
        Route::get('stores/{store}/kiosk-settings', [TerminalController::class, 'kioskSettings'])->middleware('perm:devices.terminals,pos.sell,settings.manage');
        Route::put('stores/{store}/kiosk-settings', [TerminalController::class, 'updateKioskSettings'])->middleware('perm:devices.terminals,settings.manage');
        Route::post('stores/{store}/kiosk-login-session', [KioskAppController::class, 'staffLoginSession'])->middleware('perm:devices.terminals,pos.sell,settings.manage');
    });

    // Warehouse Departments & Product Routing
    Route::middleware(['module:warehouse', 'entitlement:module.warehouse'])->group(function () {
        Route::post('warehouses/{warehouse}/quick-restock', [WarehouseController::class, 'quickRestock'])->middleware('perm:warehouse.manage,inventory.adjust,inventory.transfer');
        Route::get('stores/{store}/warehouse/departments', [WarehouseController::class, 'departments'])->middleware('perm:warehouse.manage,inventory.view,orders.view,settings.printer');
        Route::post('stores/{store}/warehouse/departments', [WarehouseController::class, 'storeDepartment'])->middleware('perm:warehouse.manage');
        Route::put('stores/{store}/warehouse/departments/{department}', [WarehouseController::class, 'updateDepartment'])->middleware('perm:warehouse.manage');
        Route::delete('stores/{store}/warehouse/departments/{department}', [WarehouseController::class, 'destroyDepartment'])->middleware('perm:warehouse.manage');
        Route::get('stores/{store}/warehouse/routing', [WarehouseController::class, 'routing'])->middleware('perm:warehouse.manage,inventory.view,orders.view,settings.printer');
        Route::put('stores/{store}/warehouse/departments/{department}/routing', [WarehouseController::class, 'saveDepartmentRouting'])->middleware('perm:warehouse.manage');
        Route::put('stores/{store}/warehouse/routing/bulk', [WarehouseController::class, 'bulkRouting'])->middleware('perm:warehouse.manage');
        Route::get('stores/{store}/locations', [WarehouseLocationController::class, 'index'])->middleware('perm:warehouse.manage,inventory.view,orders.view');
        Route::post('stores/{store}/locations', [WarehouseLocationController::class, 'store'])->middleware('perm:warehouse.manage');
        Route::put('stores/{store}/locations/{location}', [WarehouseLocationController::class, 'update'])->middleware('perm:warehouse.manage');
        Route::delete('stores/{store}/locations/{location}', [WarehouseLocationController::class, 'destroy'])->middleware('perm:warehouse.manage');
        Route::get('stores/{store}/locations/{location}/label', [WarehouseLocationController::class, 'label'])->middleware('perm:warehouse.manage,inventory.view');
    });

    Route::middleware('module:integrations')->group(function () {
        Route::get('integrations', [IntegrationController::class, 'index'])->middleware('perm:integrations.manage,fashion.manage');
        Route::get('integrations/channel-status', [IntegrationController::class, 'channelStatus'])->middleware('perm:integrations.manage,settings.view,settings.manage,marketing.manage,storefront.manage,purchases.view');
        Route::middleware('feature:settings.masked_calling')->group(function () {
            Route::get('integrations/voice-calling', [MaskedCallingController::class, 'showTenantSettings'])->middleware('perm:integrations.manage,settings.view,settings.manage');
            Route::put('integrations/voice-calling', [MaskedCallingController::class, 'updateTenantSettings'])->middleware('perm:integrations.manage,settings.manage');
            Route::post('integrations/voice-calling/test', [MaskedCallingController::class, 'testTenantCall'])->middleware('perm:integrations.manage,settings.manage');
        });
        Route::get('integrations/{provider}', [IntegrationController::class, 'show'])->middleware('perm:integrations.manage,fashion.manage');
        Route::put('integrations/{provider}', [IntegrationController::class, 'update'])->middleware('perm:integrations.manage,fashion.manage');
        Route::post('integrations/{provider}/test', [IntegrationController::class, 'test'])->middleware('perm:integrations.manage,fashion.manage');
        Route::post('integrations/{provider}/sync', [IntegrationController::class, 'sync'])->middleware('perm:integrations.manage,fashion.manage');
        Route::post('integrations/{provider}/stores', [IntegrationController::class, 'saveShop'])->middleware('perm:integrations.manage,fashion.manage');
        Route::delete('integrations/{provider}/stores/{shopId}', [IntegrationController::class, 'removeShop'])->middleware('perm:integrations.manage,fashion.manage');
        Route::post('integrations/{provider}/reset-mappings', [IntegrationController::class, 'resetMappings'])->middleware('perm:integrations.manage,fashion.manage');
        Route::delete('integrations/{provider}/logs', [IntegrationController::class, 'clearLogs'])->middleware('perm:integrations.manage,fashion.manage');
        Route::post('integrations/{provider}/send-test', [ChannelMessagingController::class, 'sendTest'])->middleware('perm:integrations.manage,settings.manage');
        Route::get('integrations/{provider}/delivery-logs', [ChannelMessagingController::class, 'deliveryLogs'])->middleware('perm:integrations.manage,settings.view');
        Route::get('integrations/whatsapp/templates', [ChannelMessagingController::class, 'whatsappTemplates'])->middleware('perm:integrations.manage,settings.view');
        Route::post('integrations/whatsapp/templates/sync', [ChannelMessagingController::class, 'syncWhatsappTemplates'])->middleware('perm:integrations.manage,settings.manage');
        Route::get('integrations/email/suppressions', [ChannelMessagingController::class, 'emailSuppressions'])->middleware('perm:integrations.manage,settings.view');
    });

    Route::get('stores/{store}/items', [StoreItemController::class, 'index'])->middleware(['perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view,orders.view,storefront.manage,fashion.manage,settings.printer', 'module:products,inventory,pos']);
    Route::get('stores/{store}/stock', [StoreItemController::class, 'index'])->middleware(['perm:inventory.view,inventory.adjust,inventory.transfer,warehouse.manage', 'module:inventory']);
    Route::get('catalog/own/categories', [TenantCatalogController::class, 'categories'])->middleware('perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view,orders.view,storefront.manage,fashion.manage,settings.printer');
    Route::post('catalog/own/categories', [TenantCatalogController::class, 'storeCategory'])->middleware('perm:catalog.manage,storefront.manage');
    Route::match(['put', 'patch'], 'catalog/own/categories/{category}', [TenantCatalogController::class, 'updateCategory'])->middleware('perm:catalog.manage,storefront.manage');
    Route::delete('catalog/own/categories/{category}', [TenantCatalogController::class, 'destroyCategory'])->middleware('perm:catalog.manage,storefront.manage');
    Route::get('catalog/own/brands', [TenantCatalogController::class, 'brands'])->middleware('perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view,orders.view,storefront.manage,fashion.manage,settings.printer');
    Route::post('catalog/own/brands', [TenantCatalogController::class, 'storeBrand'])->middleware('perm:catalog.manage');
    Route::match(['put', 'patch'], 'catalog/own/brands/{brand}', [TenantCatalogController::class, 'updateBrand'])->middleware('perm:catalog.manage');
    Route::delete('catalog/own/brands/{brand}', [TenantCatalogController::class, 'destroyBrand'])->middleware('perm:catalog.manage');
    Route::get('catalog/own/units', [TenantCatalogController::class, 'units'])->middleware('perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view,orders.view,storefront.manage,fashion.manage,settings.printer');
    Route::post('catalog/own/units', [TenantCatalogController::class, 'storeUnit'])->middleware('perm:catalog.manage');
    Route::match(['put', 'patch'], 'catalog/own/units/{unit}', [TenantCatalogController::class, 'updateUnit'])->middleware('perm:catalog.manage');
    Route::delete('catalog/own/units/{unit}', [TenantCatalogController::class, 'destroyUnit'])->middleware('perm:catalog.manage');
    Route::middleware('feature:products.size_guides')->group(function () {
        Route::get('catalog/own/size-guides', [SizeGuideController::class, 'index'])->middleware('perm:catalog.view,catalog.manage,fashion.manage,pos.sell,inventory.view');
        Route::post('catalog/own/size-guides', [SizeGuideController::class, 'store'])->middleware('perm:catalog.manage,fashion.manage');
        Route::match(['put', 'patch'], 'catalog/own/size-guides/{guide}', [SizeGuideController::class, 'update'])->middleware('perm:catalog.manage,fashion.manage');
        Route::delete('catalog/own/size-guides/{guide}', [SizeGuideController::class, 'destroy'])->middleware('perm:catalog.manage,fashion.manage');
    });
    Route::post('catalog/own/products', [TenantCatalogController::class, 'storeProduct'])->middleware('perm:catalog.manage');
    Route::post('catalog/own/products/import', [TenantCatalogController::class, 'importProducts'])->middleware('perm:products.import_export,catalog.manage');
    Route::get('catalog/own/products/import-template', [TenantCatalogController::class, 'downloadImportTemplate'])->middleware('perm:products.import_export,catalog.manage');
    Route::post('catalog/own/categories/import', [TenantCatalogController::class, 'importCategories'])->middleware('perm:products.import_export,catalog.manage');
    Route::get('catalog/own/imports/{id}/status', [TenantCatalogController::class, 'importStatus'])->middleware('perm:products.import_export,catalog.manage');
    Route::post('catalog/own/products/prices', [TenantCatalogController::class, 'updatePrices'])->middleware('perm:products.price_override,catalog.manage');
    Route::post('catalog/own/products/opening', [TenantCatalogController::class, 'openingStock'])->middleware('perm:inventory.adjust,catalog.manage');
    Route::get('catalog/own/products/{item}', [TenantCatalogController::class, 'showProduct'])->middleware('perm:catalog.view,catalog.manage,inventory.view,pos.sell');
    Route::match(['put', 'patch'], 'catalog/own/products/{item}', [TenantCatalogController::class, 'updateProduct'])->middleware('perm:catalog.manage');
    Route::post('catalog/own/products/{item}/duplicate', [TenantCatalogController::class, 'duplicateProduct'])->middleware('perm:catalog.manage');
    Route::delete('catalog/own/products/{item}', [TenantCatalogController::class, 'destroyProduct'])->middleware('perm:catalog.manage');
    Route::get('catalog/own/labels', [TenantCatalogController::class, 'labels'])->middleware('perm:catalog.view,catalog.manage,pos.sell,inventory.view');
    Route::post('stores/{store}/items/from-catalog', [StoreItemController::class, 'fromCatalog'])->middleware('perm:catalog.manage');
    Route::post('stores/{store}/items/bulk-from-catalog', [StoreItemController::class, 'bulkFromCatalog'])->middleware('perm:catalog.manage');
    Route::get('catalog/own/products/{item}/subscription', [StoreItemController::class, 'getSubscription'])->middleware('perm:catalog.view,catalog.manage');
    Route::post('catalog/own/products/{item}/subscription', [StoreItemController::class, 'updateSubscription'])->middleware('perm:catalog.manage');
    Route::get('stores/{store}/pos/lookup', [StoreItemController::class, 'lookup'])->middleware(['perm:catalog.view,catalog.manage,pos.sell,inventory.view,purchases.view,orders.view,storefront.manage,fashion.manage,settings.printer', 'module:pos']);
    Route::post('stores/{store}/adjustments', [StoreItemController::class, 'adjust'])->middleware(['perm:inventory.adjust', 'idempotent:inventory.adjust', 'module:inventory']);
    Route::patch('stores/{store}/items/{item}/reorder', [StoreItemController::class, 'reorder'])->middleware(['perm:inventory.adjust', 'module:inventory']);
    Route::post('stores/{store}/items/{item}/popular', [StoreItemController::class, 'togglePopular'])->middleware(['perm:catalog.manage,storefront.manage', 'module:online_store']);
    Route::put('stores/{store}/popular-items', [StoreItemController::class, 'syncPopularItems'])->middleware(['perm:catalog.manage,storefront.manage', 'module:online_store']);
    Route::get('stores/{store}/recommendation-rules', [RecommendationRuleController::class, 'index'])->middleware('perm:catalog.manage,storefront.manage,catalog.view,pos.sell');
    Route::post('stores/{store}/recommendation-rules', [RecommendationRuleController::class, 'store'])->middleware('perm:catalog.manage,storefront.manage');
    Route::put('stores/{store}/recommendation-rules/{rule}', [RecommendationRuleController::class, 'update'])->middleware('perm:catalog.manage,storefront.manage');
    Route::patch('stores/{store}/recommendation-rules/{rule}/toggle', [RecommendationRuleController::class, 'toggle'])->middleware('perm:catalog.manage,storefront.manage');
    Route::post('stores/{store}/recommendation-rules/{rule}/duplicate', [RecommendationRuleController::class, 'duplicate'])->middleware('perm:catalog.manage,storefront.manage');
    Route::delete('stores/{store}/recommendation-rules/{rule}', [RecommendationRuleController::class, 'destroy'])->middleware('perm:catalog.manage,storefront.manage');
    Route::post('stores/{store}/recommendations', [RecommendationRuleController::class, 'resolve'])->middleware('perm:pos.sell,catalog.view,catalog.manage,storefront.manage');
    Route::get('stores/{store}/catalog-overview', [CatalogOverviewController::class, 'overview'])->middleware('perm:catalog.view,catalog.manage,products.view');
    Route::put('tenant/categories/reorder', [CatalogOverviewController::class, 'reorderCategories'])->middleware('perm:catalog.manage');
    Route::put('stores/{store}/items/reorder', [CatalogOverviewController::class, 'reorderItems'])->middleware('perm:catalog.manage');
    Route::middleware('module:pos')->group(function () {
        Route::get('stores/{store}/quick-keys', [StoreItemController::class, 'quickKeys'])->middleware('perm:catalog.view,catalog.manage,pos.sell');
        Route::put('stores/{store}/quick-keys', [StoreItemController::class, 'saveQuickKeys'])->middleware('perm:catalog.manage');
        Route::post('stores/{store}/shifts/open', [PosShiftController::class, 'openShift'])->middleware('perm:pos.shift,pos.sell');
        Route::get('stores/{store}/shifts/current', [PosShiftController::class, 'currentShift'])->middleware('perm:pos.shift,pos.sell');
        Route::get('stores/{store}/pos-bootstrap', [PosAppController::class, 'bootstrap'])->middleware('perm:pos.sell,pos.shift,pos.returns,pos.void,orders.view,orders.manage,catalog.view,catalog.manage,reports.view,settings.printer,devices.terminals,settings.manage');
        Route::get('stores/{store}/pos-sync-pulse', [PosAppController::class, 'syncPulse'])->middleware('perm:pos.sell,pos.shift,pos.returns,pos.void,orders.view,orders.manage,catalog.view,catalog.manage,reports.view,settings.printer,devices.terminals,settings.manage');
        Route::post('stores/{store}/pos/coupons/validate', [PosAppController::class, 'validateCoupon'])->middleware('perm:pos.sell');
        Route::post('pos/staff-pin-login', [PosAppController::class, 'staffPinLogin'])->middleware(['perm:pos.sell,pos.shift', 'throttle:5,1']);
        Route::post('pos/terminals/{terminal}/heartbeat', [PosAppController::class, 'terminalHeartbeat'])->middleware('perm:pos.sell,pos.shift,pos.returns,pos.void,orders.view,orders.manage,catalog.view,catalog.manage,reports.view,settings.printer,devices.terminals,settings.manage');
        Route::get('pos/terminals/{terminal}/security', [PosAppController::class, 'getTerminalSecurity'])->middleware('perm:pos.sell,pos.shift,devices.terminals,settings.manage');
        Route::patch('pos/terminals/{terminal}/security', [PosAppController::class, 'updateTerminalSecurity'])->middleware(['perm:pos.sell,pos.shift,devices.terminals,settings.manage', 'throttle:20,1']);
        Route::post('pos/terminals/{terminal}/unpair-device', [PosAppController::class, 'unpairTerminalFromDevice'])->middleware('perm:pos.sell,pos.shift,devices.terminals,settings.printer,settings.manage');
        Route::post('pos-app/push-tokens', [PosAppController::class, 'registerPushToken'])->middleware('throttle:60,1');
        Route::delete('pos-app/push-tokens', [PosAppController::class, 'unregisterPushToken'])->middleware('throttle:60,1');
    });
    // F-20: Paired POS/Kiosk TerminalDevice Sanctum token refresh with 60s grace window
    Route::post('pos/terminal/token/refresh', [TerminalController::class, 'refreshTerminalToken'])->middleware('throttle:30,1');
    Route::post('stores/{store}/demo-seed', [PosAppController::class, 'seedDemoCatalog'])->middleware('perm:catalog.manage,settings.manage,pos.sell');
    Route::get('stores/{store}/receipt', [StoreReceiptSettingsController::class, 'receiptSettings'])->middleware('perm:pos.sell,pos.shift,orders.view,settings.printer,storefront.manage,settings.manage');
    Route::put('stores/{store}/receipt', [StoreReceiptSettingsController::class, 'updateReceiptSettings'])->middleware('perm:settings.manage,settings.printer,storefront.manage,fashion.manage,loyalty.manage');
    Route::post('stores/{store}/online-store/media', [StoreReceiptSettingsController::class, 'uploadOnlineStoreMedia'])->middleware(['perm:storefront.manage,settings.manage,fashion.manage', 'module:online_store']);
    Route::post('stores/{store}/pos/dynamic-qr', [SaleController::class, 'posDynamicQr'])->middleware(['perm:pos.sell', 'module:pos']);
    Route::get('stores/{store}/pos/dynamic-qr/{transactionId}/status', [SaleController::class, 'posDynamicQrStatus'])->middleware(['perm:pos.sell', 'module:pos']);
    Route::get('stores/{store}/hours', [StoreReceiptSettingsController::class, 'hours']);
    Route::put('stores/{store}/hours', [StoreReceiptSettingsController::class, 'updateHours'])->middleware('perm:settings.hours,settings.manage');
    Route::put('stores/{store}/availability', [StoreReceiptSettingsController::class, 'updateOrderingStatus'])->middleware('perm:settings.hours,settings.manage');
    Route::patch('stores/{store}/ordering-status', [StoreReceiptSettingsController::class, 'updateOrderingStatus'])->middleware('perm:settings.hours,settings.manage');
    Route::middleware('module:pos')->group(function () {
        Route::post('stores/{store}/shifts/close', [PosShiftController::class, 'closeShift'])->middleware('perm:pos.shift,pos.sell');
        Route::get('stores/{store}/shifts/reading', [PosShiftController::class, 'reading'])->middleware('perm:pos.shift,pos.sell');
        Route::post('stores/{store}/shifts/cash', [PosShiftController::class, 'cashMovement'])->middleware('perm:pos.shift,pos.sell');
        Route::post('stores/{store}/pos/quote', [SaleController::class, 'posQuote'])->middleware('perm:pos.sell');
        Route::post('stores/{store}/sales', [SaleController::class, 'sell'])->middleware(['perm:pos.sell', 'idempotent:pos.sale']);
        Route::post('stores/{store}/pos/verify-pin', [SaleController::class, 'verifyPosPin'])->middleware(['perm:pos.sell,pos.void,settings.manage', 'throttle:5,1']);
        Route::get('stores/{store}/sales/find', [SaleController::class, 'findSale'])->middleware('perm:pos.sell,pos.returns,orders.view');
        Route::post('sales/{sale}/returns', [SaleController::class, 'returnSale'])->middleware(['perm:pos.returns', 'idempotent:pos.return']);
        Route::post('sales/{sale}/exchange', [SaleController::class, 'exchange'])->middleware(['perm:pos.returns', 'idempotent:pos.exchange']);
        Route::post('stores/{store}/number-blocks', [SaleController::class, 'numberBlock'])->middleware('perm:pos.sell,settings.manage');
        Route::post('stores/{store}/sales/sync', [SaleController::class, 'sync'])->middleware('perm:pos.sell');
        Route::post('sales/{sale}/void', [SaleController::class, 'void'])->middleware(['perm:pos.void', 'idempotent:pos.void']);
        Route::get('stores/{store}/sales/{sale}/e-invoice', [EInvoiceController::class, 'show'])->middleware('perm:pos.sell,reports.view');
        Route::post('stores/{store}/sales/{sale}/e-invoice/regenerate', [EInvoiceController::class, 'regenerate'])->middleware('perm:pos.sell,settings.manage');
        Route::post('stores/{store}/sales/{sale}/e-invoice/cancel', [EInvoiceController::class, 'cancel'])->middleware('perm:pos.sell,pos.void');
    });
    Route::get('sales/{sale}/receipt', [SaleController::class, 'receipt'])->middleware(['perm:pos.sell,pos.returns,orders.view', 'module:pos,orders']);
    Route::get('sales/{sale}/invoice-pdf', [InvoicePdfController::class, 'staffSaleInvoicePdf'])->middleware(['perm:pos.sell,orders.view,orders.manage', 'module:pos,orders']);
    Route::post('stores/{store}/returns/{return}/print', [InvoicePdfController::class, 'printReturnCreditNote'])->middleware(['perm:pos.returns,orders.manage', 'module:pos,orders']);
    Route::middleware('module:customers')->group(function () {
        Route::get('customers', [CustomerController::class, 'index'])->middleware('perm:customers.view,pos.sell,orders.view,storefront.manage');
        Route::post('customers', [CustomerController::class, 'store'])->middleware('perm:customers.manage,pos.sell');
        Route::post('customers/import', [CustomerController::class, 'import'])->middleware('perm:customers.manage');
        Route::get('customers/export', [CustomerController::class, 'export'])->middleware('perm:customers.view');
        Route::middleware('feature:customers.deletion_requests')->group(function () {
            Route::get('customers/deletion-requests', [CustomerDeletionRequestController::class, 'index'])->middleware('perm:customers.manage,customers.delete,settings.manage');
            Route::post('customers/deletion-requests/{request}/approve', [CustomerDeletionRequestController::class, 'approve'])->middleware('perm:customers.manage,customers.delete,settings.manage');
            Route::post('customers/deletion-requests/{request}/reject', [CustomerDeletionRequestController::class, 'reject'])->middleware('perm:customers.manage,customers.delete,settings.manage');
        });
        Route::put('customers/{customer}', [CustomerController::class, 'update'])->middleware('perm:customers.manage');
        Route::delete('customers/{customer}', [CustomerController::class, 'destroy'])->middleware('perm:customers.manage');
        Route::get('customers/{customer}/sales', [CustomerController::class, 'sales'])->middleware('perm:customers.view,pos.sell');
        Route::get('customers/{customer}', [CustomerController::class, 'show'])->middleware('perm:customers.view,pos.sell');
        Route::post('customers/{customer}/addresses', [CustomerController::class, 'address'])->middleware('perm:customers.manage,pos.sell');
        Route::post('customers/{customer}/feedback', [CustomerController::class, 'feedback'])->middleware('perm:customers.manage,pos.sell');
    });
    Route::middleware('module:customers,marketing')->group(function () {
        Route::get('segments', [CustomerController::class, 'segments'])->middleware('perm:customers.view,marketing.manage');
        Route::post('segments', [CustomerController::class, 'storeSegment'])->middleware('perm:customers.manage,marketing.manage');
        Route::get('segments/{segment}', [CustomerController::class, 'showSegment'])->middleware('perm:customers.view,marketing.manage');
        Route::post('segments/{segment}/customers', [CustomerController::class, 'attachSegment'])->middleware('perm:customers.manage,marketing.manage');
    });
    Route::get('staff', [StaffController::class, 'index'])->middleware('perm:staff.view,staff.manage');
    Route::post('staff', [StaffController::class, 'store'])->middleware('perm:staff.manage');
    Route::match(['put', 'patch'], 'staff/{staff}', [StaffController::class, 'update'])->middleware('perm:staff.manage');
    Route::delete('staff/{staff}', [StaffController::class, 'destroy'])->middleware('perm:staff.manage');
    Route::post('staff/pin', [StaffController::class, 'pin']);
    Route::get('roles', [StaffController::class, 'roles'])->middleware('perm:staff.view,staff.manage');
    Route::post('roles', [StaffController::class, 'storeRole'])->middleware('perm:staff.manage');
    Route::match(['put', 'patch'], 'roles/{role}', [StaffController::class, 'updateRole'])->middleware('perm:staff.manage');
    Route::delete('roles/{role}', [StaffController::class, 'destroyRole'])->middleware('perm:staff.manage');
    Route::middleware('module:hrm')->group(function () {
        Route::get('attendance', [AttendanceController::class, 'index'])->middleware('perm:staff.attendance,staff.manage,hrm.view,hrm.manage');
        Route::post('attendance/in', [AttendanceController::class, 'in'])->middleware('perm:staff.attendance,staff.manage,hrm.manage');
        Route::post('attendance/out', [AttendanceController::class, 'out'])->middleware('perm:staff.attendance,staff.manage,hrm.manage');
    });
    Route::get('orders/poll-summary', [SaleController::class, 'pollSummary'])->middleware(['perm:orders.view,orders.manage,orders.delivery,delivery.dispatch,pos.sell,storefront.manage', 'module:orders']);
    Route::get('orders', [SaleController::class, 'orders'])->middleware(['perm:orders.view,orders.manage,orders.delivery,delivery.dispatch,pos.sell,storefront.manage', 'module:orders']);
    Route::post('sales/{sale}/packing', [SaleController::class, 'packing'])->middleware(['perm:orders.manage,pos.sell', 'module:pos,orders']);
    Route::middleware('module:devices')->group(function () {
        Route::get('store-display/holds', [PosHoldController::class, 'storeDisplayHolds'])->middleware('perm:orders.view,orders.manage,pos.sell');
        Route::delete('store-display/holds/{hold}', [PosHoldController::class, 'deleteStoreDisplayHold'])->middleware('perm:orders.manage,pos.sell');
    });
    Route::get('pick-list', [SaleController::class, 'pickList'])->middleware('perm:orders.view,orders.manage,pos.sell');
    Route::get('notifications', [NotificationController::class, 'index']);
    Route::post('notifications/read-all', [NotificationController::class, 'markAllRead']);
    Route::post('notifications/{id}/read', [NotificationController::class, 'markRead']);
    Route::delete('notifications/{id}', [NotificationController::class, 'destroy']);
    Route::post('notifications/clear', [NotificationController::class, 'clearAll']);
    Route::get('realtime/stream', [RealtimeStreamController::class, 'stream']);
    Route::middleware('module:ai_assistant')->group(function () {
        Route::post('ai/reports', [ReportAnswerController::class, 'ask'])->middleware(['perm:ai.tools', 'throttle:ai-chat']);
        Route::post('ai/assistant', [AiAssistantController::class, 'tenantChat'])->middleware(['perm:ai.tools', 'throttle:ai-chat']);
        Route::get('ai/status', [AiAssistantController::class, 'status']);
        Route::get('ai/usage', [AiAssistantController::class, 'tenantUsage'])->middleware('perm:ai.tools,reports.view,settings.billing');
        Route::post('ai/extract-products', [AiAssistantController::class, 'extractProducts'])->middleware(['perm:ai.tools', 'feature:products.ai_upload', 'throttle:ai-bulk']);
        Route::post('ai/publish-products', [AiAssistantController::class, 'publishProducts'])->middleware(['perm:ai.tools', 'perm:catalog.manage', 'feature:products.ai_upload']);
        Route::get('ai/bulk-summary', [AiAssistantController::class, 'bulkSummary'])->middleware(['perm:ai.tools', 'feature:products.ai_bulk']);
        Route::post('ai/bulk-run', [AiAssistantController::class, 'bulkRun'])->middleware(['perm:ai.tools', 'feature:products.ai_bulk', 'throttle:ai-bulk']);
        Route::post('ai/translate-product', [AiAssistantController::class, 'translateProduct'])->middleware(['perm:ai.tools', 'throttle:ai-chat']);
        Route::post('ai/translate-all-products', [AiAssistantController::class, 'translateAllProducts'])->middleware(['perm:ai.tools', 'throttle:ai-bulk']);
        Route::post('ai/generate-product-description', [AiAssistantController::class, 'generateProductDescription'])->middleware(['perm:ai.tools,catalog.manage', 'throttle:ai-chat']);
        Route::post('ai/generate-product-image', [AiAssistantController::class, 'generateProductImage'])->middleware(['perm:ai.tools,catalog.manage', 'throttle:ai-media']);
        Route::post('ai/generate-image', [AiMediaController::class, 'generate'])->middleware(['perm:ai.tools,catalog.manage', 'throttle:ai-media']);
        Route::post('ai/generate-image/{media}/apply', [AiMediaController::class, 'apply'])->middleware('perm:ai.tools,catalog.manage');
        Route::delete('ai/generate-image/{media}', [AiMediaController::class, 'reject'])->middleware('perm:ai.tools,catalog.manage');
        Route::post('ai/generate-image/bulk', [AiMediaController::class, 'bulkGenerate'])->middleware(['perm:ai.tools,catalog.manage', 'throttle:ai-bulk']);
        Route::get('ai/bulk-jobs/{job}', [AiMediaController::class, 'bulkJobStatus'])->middleware('perm:ai.tools,catalog.manage');
        Route::get('ai/reports/saved', [ReportAnswerController::class, 'saved'])->middleware('perm:ai.tools');
        Route::post('ai/reports/saved', [ReportAnswerController::class, 'save'])->middleware('perm:ai.tools');
    });

    // Menu / Catalog Time Slots Routes (One Page Add/Edit/Channel/Category Assignment)
    Route::middleware('module:products')->group(function () {
        Route::get('time-slots', [TimeSlotController::class, 'index'])->middleware('perm:catalog.time_slots,catalog.view,orders.view,pos.sell');
        Route::post('time-slots', [TimeSlotController::class, 'store'])->middleware('perm:catalog.time_slots');
        Route::match(['put', 'patch'], 'time-slots/{id}', [TimeSlotController::class, 'update'])->middleware('perm:catalog.time_slots');
        Route::delete('time-slots/{id}', [TimeSlotController::class, 'destroy'])->middleware('perm:catalog.time_slots');
        Route::get('time-slots/restrictions', [TimeSlotController::class, 'currentRestrictions'])->middleware('perm:catalog.time_slots,catalog.view,orders.view,pos.sell');
    });
    // W4.3 (D7): Quick-commerce Delivery scheduled time slots with capacity & holiday exceptions
    Route::middleware(['module:online_store', 'feature:online_store.delivery_slots'])->group(function () {
        Route::get('delivery-time-slots', [DeliveryTimeSlotController::class, 'index'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage,orders.view');
        Route::put('delivery-time-slots/promise', [DeliveryTimeSlotController::class, 'updatePromise'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
        Route::post('delivery-time-slots', [DeliveryTimeSlotController::class, 'store'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
        Route::match(['put', 'patch'], 'delivery-time-slots/{id}', [DeliveryTimeSlotController::class, 'update'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
        Route::delete('delivery-time-slots/{id}', [DeliveryTimeSlotController::class, 'destroy'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
        Route::post('delivery-time-slots/exceptions', [DeliveryTimeSlotController::class, 'storeException'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
        Route::delete('delivery-time-slots/exceptions/{id}', [DeliveryTimeSlotController::class, 'destroyException'])->middleware('perm:catalog.time_slots,settings.hours,storefront.manage');
    });
    // Printing System Routes
    Route::middleware('module:devices')->group(function () {
        Route::post('print-jobs/preview', [PrintJobController::class, 'preview'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::post('print-jobs/purge', [PrintJobController::class, 'purge'])->middleware('perm:settings.printer,settings.manage');
        Route::get('print-jobs', [PrintJobController::class, 'index'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::post('print-jobs', [PrintJobController::class, 'store'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::match(['post', 'put'], 'print-jobs/{job}/ack', [PrintJobController::class, 'ack'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::post('print-jobs/{job}/retry', [PrintJobController::class, 'retry'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::post('print-jobs/{job}/cancel', [PrintJobController::class, 'cancel'])->middleware('perm:settings.printer,settings.manage');

        Route::get('printers', [PrinterController::class, 'index'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::post('printers', [PrinterController::class, 'store'])->middleware('perm:settings.printer');
        Route::get('printers/discover', [PrinterController::class, 'discover'])->middleware('perm:settings.printer');
        Route::post('printers/pair', [PrinterController::class, 'pairSubmit'])->middleware('perm:settings.printer');
        Route::post('printers/pair-code', [PrinterController::class, 'pairInitiate'])->middleware('perm:settings.printer');
        Route::post('printers/pair-handoff', [PrintAgentController::class, 'pairHandoff'])->middleware('perm:settings.printer,pos.sell,orders.manage');
        Route::put('printers/{printer}', [PrinterController::class, 'update'])->middleware('perm:settings.printer');
        Route::delete('printers/{printer}', [PrinterController::class, 'destroy'])->middleware('perm:settings.printer');
        Route::post('printers/{printer}/test-print', [PrinterController::class, 'testPrint'])->middleware('perm:settings.printer');
        Route::post('printers/{printer}/heartbeat', [PrinterController::class, 'heartbeat'])->middleware('perm:settings.printer,pos.sell');

        Route::get('print-profiles', [PrintProfileController::class, 'index'])->middleware('perm:settings.printer,pos.sell');
        Route::match(['post', 'put'], 'print-profiles', [PrintProfileController::class, 'save'])->middleware('perm:settings.printer');
    });

    Route::post('templates/preview', [TemplateController::class, 'preview'])->middleware('perm:settings.printer,pos.sell,settings.manage');
    Route::get('templates/{kind}', [TemplateController::class, 'show'])->middleware('perm:settings.printer,pos.sell,settings.manage');
    Route::put('templates/{kind}', [TemplateController::class, 'update'])->middleware('perm:settings.manage');

    Route::middleware('module:orders')->group(function () {
        Route::get('orders/{order}', [SaleController::class, 'show'])->middleware('perm:orders.view,orders.manage,orders.delivery,delivery.dispatch,pos.sell');
        Route::get('orders/{order}/call-logs', [MaskedCallingController::class, 'orderCallLogs'])->middleware('perm:orders.view,orders.manage,orders.delivery,delivery.dispatch,pos.sell');
        Route::post('orders/{order}/transitions', [SaleController::class, 'transition'])->middleware('perm:orders.manage,pos.sell');
        Route::patch('orders/{order}/estimated-delivery', [SaleController::class, 'updateEstimatedDelivery'])->middleware('perm:orders.manage,pos.sell');
        Route::post('orders/{order}/cancel', [SaleController::class, 'cancelOrder'])->middleware('perm:orders.manage,pos.sell');
        Route::post('orders/{order}/proof', [SaleController::class, 'proof'])->middleware('perm:orders.manage,orders.delivery,delivery.dispatch');
        Route::get('order-returns', [OrderReturnController::class, 'index'])->middleware('perm:orders.view,orders.manage,pos.returns');
        Route::get('order-returns/{returnId}', [OrderReturnController::class, 'show'])->middleware('perm:orders.view,orders.manage,pos.returns');
        Route::post('order-returns/{returnId}/review', [OrderReturnController::class, 'review'])->middleware(['perm:pos.returns,settings.manage', 'idempotent:order.return.review']);
        Route::post('order-returns/{returnId}/inspect-refund', [OrderReturnController::class, 'inspectAndRefund'])->middleware(['perm:pos.returns,settings.manage', 'idempotent:order.return.inspect']);
    });
    Route::get('settings/portal-auth', [PortalAuthController::class, 'getTenantPortalAuth'])->middleware('perm:settings.manage,staff.manage,delivery.settings');
    Route::put('settings/portal-auth', [PortalAuthController::class, 'updateTenantPortalAuth'])->middleware('perm:settings.manage,staff.manage,delivery.settings');
    Route::middleware('module:delivery')->group(function () {
        Route::get('delivery/dashboard', [DeliveryDeskController::class, 'dashboard'])->middleware('perm:delivery.dashboard,orders.delivery,delivery.dispatch,orders.manage');
        Route::get('delivery/inbox', [DeliveryDeskController::class, 'inbox'])->middleware('perm:delivery.chat,orders.delivery,delivery.dispatch,orders.manage');
        Route::get('delivery/settings', [DeliveryDeskController::class, 'settings'])->middleware('perm:delivery.settings,orders.delivery,delivery.dispatch,storefront.manage');
        Route::put('delivery/settings', [DeliveryDeskController::class, 'updateSettings'])->middleware('perm:delivery.settings,orders.delivery,delivery.dispatch,storefront.manage');
        Route::get('delivery/drivers', [DeliveryDeskController::class, 'driversList'])->middleware('perm:delivery.dispatch,orders.manage,storefront.manage');
        Route::post('delivery/drivers', [DeliveryDeskController::class, 'createDriver'])->middleware('perm:staff.manage,settings.manage');
        Route::put('delivery/drivers/{id}', [DeliveryDeskController::class, 'updateDriver'])->whereUuid('id')->middleware('perm:staff.manage,settings.manage');
        Route::delete('delivery/drivers/{id}', [DeliveryDeskController::class, 'deleteDriver'])->whereUuid('id')->middleware('perm:staff.manage,settings.manage');
        Route::post('delivery/drivers/{driver}/cod-remit', [DeliveryDeskController::class, 'remitDriverCod'])->whereUuid('driver')->middleware('perm:orders.delivery,delivery.dashboard,delivery.dispatch,orders.manage');
        Route::get('delivery/orders/{order}/messages', [DeliveryDeskController::class, 'thread'])->middleware('perm:delivery.chat,orders.delivery,delivery.dispatch,orders.manage');
        Route::post('delivery/orders/{order}/messages', [DeliveryDeskController::class, 'reply'])->middleware('perm:delivery.chat,orders.delivery,delivery.dispatch,orders.manage');
        Route::get('delivery/orders', [SaleController::class, 'deliveryOrders'])->middleware('perm:orders.view,orders.manage,orders.delivery,delivery.dispatch,pos.sell');
        Route::post('delivery/orders/{order}/assign', [SaleController::class, 'assignDeliveryStaff'])->middleware('perm:delivery.dispatch,orders.manage,storefront.manage');
        Route::post('delivery/orders/{order}/status', [SaleController::class, 'updateDeliveryStatus'])->middleware('perm:orders.delivery,delivery.dispatch,orders.manage');
        Route::post('stores/{store}/delivery-zones', [StoreReceiptSettingsController::class, 'addZone'])->middleware('perm:storefront.manage,settings.manage,orders.manage,delivery.dispatch');

        // Fleet Management & Multi-Stop Dispatch Routes
        Route::get('fleet/dispatch', [FleetController::class, 'dispatch'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/dispatchable-items', [FleetController::class, 'dispatchableItems'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/vehicles', [FleetController::class, 'storeVehicle'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::put('fleet/vehicles/{vehicle}', [FleetController::class, 'updateVehicle'])->whereUuid('vehicle')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::delete('fleet/vehicles/{vehicle}', [FleetController::class, 'destroyVehicle'])->whereUuid('vehicle')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/trips', [FleetController::class, 'trips'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/trips', [FleetController::class, 'storeTrip'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/trips/{trip}/update', [FleetController::class, 'updateTrip'])->whereUuid('trip')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/drivers', [FleetController::class, 'drivers'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/drivers/{driver}/reassign', [FleetController::class, 'reassignDriver'])->whereUuid('driver')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/performance', [FleetController::class, 'performance'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');

        // Fleet Hardware GPS Telematics, Playback, Geofences & Alerts (Wave 2-A Batch B5)
        Route::get('fleet/devices', [FleetTelematicsAdminController::class, 'indexDevices'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/devices', [FleetTelematicsAdminController::class, 'storeDevice'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/devices/detected', [FleetTelematicsAdminController::class, 'detectedDevices'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::put('fleet/devices/{device}', [FleetTelematicsAdminController::class, 'updateDevice'])->whereUuid('device')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::delete('fleet/devices/{device}', [FleetTelematicsAdminController::class, 'destroyDevice'])->whereUuid('device')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/devices/{device}/rotate-token', [FleetTelematicsAdminController::class, 'rotateDeviceToken'])->whereUuid('device')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/devices/{device}/ping-status', [FleetTelematicsAdminController::class, 'pingStatus'])->whereUuid('device')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/trips/{trip}/playback', [FleetTelematicsAdminController::class, 'tripPlayback'])->whereUuid('trip')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/vehicles/{vehicle}/history', [FleetTelematicsAdminController::class, 'vehicleHistory'])->whereUuid('vehicle')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/geofences', [FleetTelematicsAdminController::class, 'indexGeofences'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/geofences', [FleetTelematicsAdminController::class, 'storeGeofence'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::put('fleet/geofences/{geofence}', [FleetTelematicsAdminController::class, 'updateGeofence'])->whereUuid('geofence')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::delete('fleet/geofences/{geofence}', [FleetTelematicsAdminController::class, 'destroyGeofence'])->whereUuid('geofence')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::get('fleet/alerts', [FleetTelematicsAdminController::class, 'indexAlerts'])->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/alerts/{alert}/acknowledge', [FleetTelematicsAdminController::class, 'acknowledgeAlert'])->whereUuid('alert')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
        Route::post('fleet/alerts/{alert}/resolve', [FleetTelematicsAdminController::class, 'resolveAlert'])->whereUuid('alert')->middleware('perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage');
    });
    // Shared Fleet Vehicle lookup accessible to Delivery, Inventory Transfers & Warehouse roles even if module:delivery is off
    Route::get('fleet/vehicles', [FleetController::class, 'vehicles'])->middleware(['perm:delivery.dashboard,delivery.dispatch,orders.delivery,orders.manage,inventory.transfer,inventory.adjust,warehouse.manage', 'module:delivery,inventory,warehouse']);
    Route::post('orders/scan-pickup', [KioskPublicController::class, 'scanPickupQr'])->middleware(['perm:orders.manage,pos.sell', 'module:orders']);
    Route::post('pos/kiosk-orders', [KioskPublicController::class, 'kioskOrder'])->middleware(['perm:pos.sell', 'module:pos']);
    Route::post('kiosk/validate-qr', [KioskPublicController::class, 'scanPickupQr'])->middleware(['perm:pos.sell', 'module:kiosks', 'entitlement:module.kiosk']);
    Route::put('stores/{store}/sections', [StoreReceiptSettingsController::class, 'saveSections'])->middleware(['perm:storefront.manage,settings.manage', 'module:online_store']);

    // Suppliers & Purchases Management
    Route::middleware('module:suppliers')->group(function () {
        Route::get('suppliers', [PurchaseController::class, 'suppliers'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('suppliers', [PurchaseController::class, 'storeSupplier'])->middleware('perm:purchases.manage');
        Route::get('suppliers/{supplier}/permissions', [PurchaseController::class, 'supplierPermissions'])->middleware('perm:purchases.manage,staff.manage,settings.manage');
        Route::put('suppliers/{supplier}/permissions', [PurchaseController::class, 'updateSupplierPermissions'])->middleware('perm:purchases.manage,staff.manage,settings.manage');
        Route::get('suppliers/export', [PurchaseController::class, 'exportSuppliers'])->middleware('perm:purchases.view,purchases.manage');
        Route::post('suppliers/import', [PurchaseController::class, 'importSuppliers'])->middleware('perm:purchases.manage');
        Route::get('suppliers/{supplier}', [PurchaseController::class, 'showSupplier'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::put('suppliers/{supplier}', [PurchaseController::class, 'updateSupplier'])->middleware('perm:purchases.manage');
        Route::delete('suppliers/{supplier}', [PurchaseController::class, 'destroySupplier'])->middleware('perm:purchases.manage');
        Route::get('suppliers/{supplier}/products', [PurchaseController::class, 'supplierProducts'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('suppliers/{supplier}/products', [PurchaseController::class, 'upsertSupplierProduct'])->middleware('perm:purchases.manage');
        Route::delete('suppliers/{supplier}/products/{product}', [PurchaseController::class, 'deleteSupplierProduct'])->middleware('perm:purchases.manage');
        Route::post('suppliers/{supplier}/payments', [PurchaseController::class, 'recordSupplierBankPayment'])->middleware('perm:purchases.manage');
        // In-Platform Supplier Workspace (for Supplier staff role & Owner/Manager)
        Route::get('supplier-workspace/dashboard', [SupplierWorkspaceController::class, 'dashboard'])->middleware('perm:supplier.dashboard,purchases.view,purchases.manage');
        Route::get('supplier-workspace/orders', [SupplierWorkspaceController::class, 'orders'])->middleware('perm:supplier.orders,supplier.status_board,purchases.view,purchases.manage');
        Route::get('supplier-workspace/orders/{po}', [SupplierWorkspaceController::class, 'showOrder'])->middleware('perm:supplier.orders,supplier.status_board,purchases.view,purchases.manage');
        Route::post('supplier-workspace/orders/{po}/stage', [SupplierWorkspaceController::class, 'updateOrderStage'])->middleware('perm:supplier.orders,supplier.status_board,purchases.manage');
        Route::post('supplier-workspace/orders/{po}/delivery-date', [SupplierWorkspaceController::class, 'updateDeliveryDate'])->middleware('perm:supplier.orders,supplier.status_board');
        Route::get('supplier-workspace/quotations', [SupplierWorkspaceController::class, 'quotations'])->middleware('perm:supplier.quotations,purchases.view,purchases.manage');
        Route::get('supplier-workspace/quotations/{quotation}', [SupplierWorkspaceController::class, 'showQuotation'])->middleware('perm:supplier.quotations,purchases.view,purchases.manage');
        Route::post('supplier-workspace/quotations', [SupplierWorkspaceController::class, 'storeQuotation'])->middleware('perm:supplier.quotations');
        Route::get('supplier-workspace/quotations/{quotation}/pdf', [SupplierWorkspaceController::class, 'downloadQuotationPdf'])->middleware('perm:supplier.quotations,purchases.view,purchases.manage');
        Route::post('supplier-workspace/quotations/{quotation}/accept', [SupplierWorkspaceController::class, 'acceptQuotation'])->middleware('perm:purchases.manage,approvals.manage');
        Route::post('supplier-workspace/quotations/{quotation}/reject', [SupplierWorkspaceController::class, 'rejectQuotation'])->middleware('perm:purchases.manage,approvals.manage');
    });
    Route::middleware('module:purchases')->group(function () {
        Route::get('purchases', [PurchaseController::class, 'index'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::get('purchases/catalog', [PurchaseController::class, 'purchaseCatalog'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('purchases/import', [PurchaseController::class, 'importPurchases'])->middleware('perm:purchases.manage');
        Route::get('purchases/grn-by-qr/{token}', [PurchaseController::class, 'grnByQr'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('purchases/grn-by-qr/{token}/confirm', [PurchaseController::class, 'confirmGrnByQr'])->middleware('perm:purchases.create_grn,purchases.manage');
        Route::post('purchases', [PurchaseController::class, 'storePurchase'])->middleware('perm:purchases.manage');
        Route::put('purchases/{purchase}', [PurchaseController::class, 'updatePurchase'])->middleware('perm:purchases.manage');
        Route::get('purchases/{purchase}/pdf', [PurchaseController::class, 'downloadPurchasePdf'])->middleware('perm:purchases.view,purchases.manage,supplier.orders');
        Route::get('purchases/{purchase}/grn/pdf', [PurchaseController::class, 'downloadGrnPdf'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('purchases/{purchase}/notify', [PurchaseController::class, 'notifyPurchase'])->middleware('perm:purchases.manage');
        Route::post('purchases/{purchase}/status', [PurchaseController::class, 'updateStatus'])->middleware('perm:purchases.manage');
        Route::post('purchases/{purchase}/goods-receipts', [PurchaseController::class, 'postGoodsReceipt'])->middleware('perm:purchases.manage,purchases.create_grn');
        Route::get('purchases/{purchase}/delivered-lines', [PurchaseController::class, 'deliveredLines'])->middleware('perm:purchases.view,purchases.manage,inventory.view,warehouse.manage');
    });
    Route::get('legal-entities', [ProjectFlowController::class, 'legalEntities'])->middleware('perm:settings.manage,branches.manage');
    Route::post('legal-entities', [ProjectFlowController::class, 'storeLegalEntity'])->middleware('perm:settings.manage,branches.manage');
    Route::put('legal-entities/{entity}', [ProjectFlowController::class, 'updateLegalEntity'])->middleware('perm:settings.manage,branches.manage');
    Route::put('stores/{store}/service-area', [ProjectFlowController::class, 'updateServiceArea'])->middleware('perm:settings.manage');
    Route::post('orders/{order}/allocate', [ProjectFlowController::class, 'allocate'])->middleware(['perm:orders.allocate', 'module:orders']);
    Route::post('orders/{order}/reserve', [ProjectFlowController::class, 'reserve'])->middleware(['perm:orders.allocate', 'module:orders']);
    Route::post('orders/{order}/lines/{line}/pick', [ProjectFlowController::class, 'pick'])->middleware(['perm:orders.pick,orders.manage,pos.sell', 'module:orders']);
    Route::get('reports/ledgers/customer-sales', [ProjectFlowController::class, 'customerSales'])->middleware(['perm:finance.ledger.customer_sales', 'module:reports']);
    Route::get('reports/ledgers/supplier-payables', [ProjectFlowController::class, 'supplierPayables'])->middleware(['perm:finance.ledger.supplier_payable', 'module:reports']);
    Route::get('reports/accounting-export', [ProjectOpsController::class, 'accountingExport'])->middleware(['perm:finance.accounting_export,reports.export', 'module:reports']);

    // Procurement Requisitions, RFQs, Supplier Quotations, Damaged Returns & 6-Family Approvals
    Route::middleware('module:purchases')->group(function () {
        Route::get('procurement/delivery-locations', [ProcurementPipelineController::class, 'deliveryLocations'])->middleware('perm:procurement.requisitions,purchases.view,purchases.manage');
        Route::get('procurement/rfqs', [ProcurementPipelineController::class, 'listRfqs'])->middleware('perm:procurement.requisitions,procurement.quotations,purchases.view,purchases.manage');
        Route::post('procurement/rfqs', [ProcurementPipelineController::class, 'createRfq'])->middleware('perm:procurement.requisitions,procurement.quotations,purchases.manage');
        Route::post('procurement/rfqs/{rfq}/send', [ProcurementPipelineController::class, 'sendRfq'])->middleware('perm:procurement.requisitions,procurement.quotations,purchases.manage');
        Route::post('procurement/quotations/{quotation}/convert-to-po', [ProcurementPipelineController::class, 'convertQuotationToPo'])->middleware('perm:procurement.quotations,purchases.manage');
        Route::get('procurement/return-replacements', [ProcurementPipelineController::class, 'listReturnReplacements'])->middleware('perm:purchases.view,purchases.manage,warehouse.manage');
        Route::post('procurement/return-replacements', [ProcurementPipelineController::class, 'createReturnReplacement'])->middleware('perm:purchases.manage,warehouse.manage');
        Route::post('procurement/return-replacements/{id}/status', [ProcurementPipelineController::class, 'updateReturnReplacementStatus'])->middleware('perm:purchases.manage,warehouse.manage,supplier.orders');
        Route::get('procurement/requisitions', [ProjectOpsController::class, 'requisitions'])->middleware('perm:procurement.requisitions,purchases.view,purchases.manage');
        Route::post('procurement/requisitions', [ProjectOpsController::class, 'storeRequisition'])->middleware('perm:procurement.requisitions,purchases.manage');
        Route::post('procurement/requisitions/{requisition}/status', [ProjectOpsController::class, 'updateRequisitionStatus'])->middleware('perm:procurement.requisitions,approvals.manage,purchases.manage');
        Route::post('procurement/requisitions/{requisition}/convert-to-po', [ProjectOpsController::class, 'convertRequisitionToPo'])->middleware('perm:procurement.requisitions,purchases.manage');
        Route::get('procurement/quotations', [ProjectOpsController::class, 'quotations'])->middleware('perm:procurement.quotations,purchases.view,purchases.manage');
        Route::post('procurement/quotations', [ProjectOpsController::class, 'storeQuotation'])->middleware('perm:procurement.quotations,purchases.manage');
        Route::post('procurement/quotations/{quotation}/select', [ProjectOpsController::class, 'selectQuotation'])->middleware('perm:procurement.quotations,approvals.manage,purchases.manage');
    });
    Route::get('approvals', [ProjectOpsController::class, 'approvals'])->middleware('perm:approvals.manage,purchases.view,orders.view,pos.sell');
    Route::get('approvals/pending-summary', [ProjectOpsController::class, 'approvalsPendingSummary'])->middleware('perm:approvals.manage,purchases.view,orders.view,pos.sell');
    Route::post('approvals', [ProjectOpsController::class, 'storeApproval'])->middleware('perm:approvals.manage,purchases.manage,inventory.adjust,pos.returns,products.price_override');
    Route::post('approvals/{approval}/decide', [ProjectOpsController::class, 'decideApproval'])->middleware('perm:approvals.manage,purchases.view,orders.view,pos.sell');
    Route::get('operations/exceptions', [ProjectOpsController::class, 'operationalExceptions'])->middleware('perm:reports.view,warehouse.manage,inventory.view');

    // Warehouse Bins, Put-Away, Condition Buckets & 6-Stage Transfers
    Route::middleware(['module:warehouse', 'entitlement:module.warehouse'])->group(function () {
        Route::get('stores/{store}/bins', [ProjectOpsController::class, 'bins'])->middleware('perm:warehouse.bins,warehouse.manage,inventory.view');
        Route::post('stores/{store}/bins', [ProjectOpsController::class, 'storeBin'])->middleware('perm:warehouse.bins,warehouse.manage');
        Route::post('stores/{store}/bins/transfer', [ProjectOpsController::class, 'transferBin'])->middleware('perm:warehouse.bins,warehouse.putaway,warehouse.manage');
        Route::put('stores/{store}/bins/{bin}', [ProjectOpsController::class, 'updateBin'])->middleware('perm:warehouse.bins,warehouse.manage');
        Route::delete('stores/{store}/bins/{bin}', [ProjectOpsController::class, 'deleteBin'])->middleware('perm:warehouse.bins,warehouse.manage');
        Route::get('stores/{store}/putaways', [ProjectOpsController::class, 'putaways'])->middleware('perm:warehouse.putaway,warehouse.manage,inventory.view');
        Route::post('stores/{store}/putaways', [ProjectOpsController::class, 'storePutaway'])->middleware('perm:warehouse.putaway,warehouse.manage');
        Route::get('stores/{store}/condition-buckets', [ProjectOpsController::class, 'conditionBuckets'])->middleware('perm:warehouse.bins,warehouse.manage,inventory.view');
        Route::post('stores/{store}/condition-buckets', [ProjectOpsController::class, 'storeConditionBucket'])->middleware('perm:warehouse.bins,warehouse.manage,inventory.adjust');
        Route::get('stores/{store}/warehouse/checklists', [ProjectOpsController::class, 'warehouseChecklists'])->middleware('perm:warehouse.manage,inventory.view');
        Route::post('stores/{store}/warehouse/checklists', [ProjectOpsController::class, 'storeWarehouseChecklist'])->middleware('perm:warehouse.manage,inventory.adjust');
    });
    Route::middleware('module:inventory')->group(function () {
        Route::post('stores/{store}/transfer-requests', [ProjectOpsController::class, 'createTransferRequest'])->middleware('perm:inventory.adjust,inventory.transfer,warehouse.manage');
        Route::get('transfers', [ProjectOpsController::class, 'listAllTransfers'])->middleware('perm:inventory.view,inventory.adjust,inventory.transfer,warehouse.manage');
        Route::get('transfers/{transfer}/document', [ProjectOpsController::class, 'transferDocument'])->middleware('perm:inventory.view,inventory.adjust,inventory.transfer,warehouse.manage');
        Route::get('transfers/{transfer}/challan.pdf', [ProjectOpsController::class, 'transferChallanPdf'])->middleware('perm:inventory.view,inventory.adjust,inventory.transfer,warehouse.manage');
        Route::get('transfers/{transfer}/eway-bill.json', [EWayBillController::class, 'transferJson'])->whereUuid('transfer')->middleware('perm:inventory.view,inventory.adjust,inventory.transfer,warehouse.manage,reports.export');
        Route::patch('transfers/{transfer}/eway-bill', [EWayBillController::class, 'updateTransfer'])->whereUuid('transfer')->middleware('perm:inventory.adjust,inventory.transfer,warehouse.manage');
        Route::post('stores/{store}/transfers/{transfer}/stage', [ProjectOpsController::class, 'advanceTransferStage'])->middleware('perm:inventory.adjust,inventory.transfer,warehouse.manage,approvals.manage');
        Route::post('stores/{store}/transfers/{transfer}/resolve-discrepancy', [ProjectOpsController::class, 'resolveTransferDiscrepancy'])->middleware('perm:inventory.adjust,inventory.transfer,warehouse.manage,approvals.manage');
        Route::get('stores/{store}/counts', [ProjectOpsController::class, 'stockCounts'])->middleware('perm:inventory.view,inventory.adjust,warehouse.manage');
    });
    Route::middleware('module:purchases')->group(function () {
        Route::get('purchases/returns', [PurchaseController::class, 'allPurchaseReturns'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::get('purchases/reorder-suggestions', [ProcurementThreeWayMatchController::class, 'reorderSuggestions'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::get('purchases/{purchase}', [PurchaseController::class, 'showPurchase'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('purchases/{purchase}/payment', [PurchaseController::class, 'recordPayment'])->middleware('perm:purchases.manage');
        Route::delete('purchases/{purchase}', [PurchaseController::class, 'destroyPurchase'])->middleware('perm:purchases.manage');

        Route::post('stores/{store}/purchases', [PurchaseController::class, 'receive'])->middleware(['perm:purchases.manage', 'idempotent:purchases.receive']);
        Route::get('stores/{store}/purchase-returns', [PurchaseController::class, 'purchaseReturns'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
        Route::post('stores/{store}/purchase-returns', [PurchaseController::class, 'purchaseReturn'])->middleware('perm:purchases.manage,purchases.create_grn');
        Route::post('stores/{store}/supplier-payments', [PurchaseController::class, 'paySupplier'])->middleware('perm:purchases.manage');
        Route::get('stores/{store}/purchases/auto-po', [PurchaseController::class, 'autoPo'])->middleware('perm:purchases.view,purchases.manage,inventory.view');
    });
    Route::middleware('module:inventory')->group(function () {
        Route::post('stores/{store}/counts', [PurchaseController::class, 'count'])->middleware('perm:inventory.adjust');
        Route::get('stores/{store}/transfers', [PurchaseController::class, 'transfers'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
        Route::post('stores/{store}/transfers', [PurchaseController::class, 'transfer'])->middleware(['perm:inventory.adjust', 'idempotent:inventory.transfer']);
        Route::post('stores/{store}/transfers/{transfer}/receive', [PurchaseController::class, 'receiveTransfer'])->middleware('perm:inventory.adjust,inventory.transfer,warehouse.manage');
        Route::get('stores/{store}/stock/alerts', [PurchaseController::class, 'alerts'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
        Route::get('stores/{store}/stock/movements', [StoreItemController::class, 'movements'])->middleware('perm:inventory.view,inventory.adjust,warehouse.manage');
        Route::get('stores/{store}/stock/expiry', [PurchaseController::class, 'expiry'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
    });
    Route::get('stores/{store}/items/{item}/activity', [StoreItemController::class, 'itemActivity'])->middleware(['perm:inventory.view,inventory.adjust,warehouse.manage,catalog.view', 'module:products,inventory,pos']);
    Route::post('stores/{store}/items/warehouse-assign', [StoreItemController::class, 'assignWarehouseItem'])->middleware(['perm:inventory.adjust,inventory.opening_stock,warehouse.manage,catalog.manage', 'module:products,inventory,pos']);
    Route::patch('stores/{store}/items/{item}/inventory-meta', [StoreItemController::class, 'updateInventoryMeta'])->middleware(['perm:inventory.adjust,warehouse.manage,catalog.manage', 'module:products,inventory,pos']);
    Route::get('stores/{store}/printer-preview-orders', [PrinterPreviewOrderController::class, 'index'])->middleware(['perm:settings.printer,orders.view', 'module:devices']);

    // Stock Alerts & Batches
    Route::middleware('module:inventory')->group(function () {
        Route::get('inventory/alerts', [StockAlertController::class, 'index'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
        Route::post('inventory/alerts/{alert}/acknowledge', [StockAlertController::class, 'acknowledge'])->middleware('perm:inventory.adjust');
        Route::post('inventory/alerts/{alert}/generate-po', [StockAlertController::class, 'generatePo'])->middleware('perm:purchases.manage,inventory.adjust');
        Route::get('inventory/items/{item}/batches', [BatchController::class, 'index'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
        Route::post('inventory/items/{item}/batches', [BatchController::class, 'store'])->middleware('perm:inventory.adjust');
        Route::get('inventory/batches/expiring', [BatchController::class, 'expiring'])->middleware('perm:inventory.view,inventory.adjust,purchases.view');
        Route::post('inventory/batches/{batch}/mark-expired', [BatchController::class, 'markExpired'])->middleware('perm:inventory.adjust');
        Route::post('inventory/batches/{batch}/recall', [BatchController::class, 'recall'])->middleware('perm:inventory.adjust');
        Route::post('inventory/batches/{batch}/unrecall', [BatchController::class, 'unrecallBatch'])->middleware('perm:inventory.adjust');
        Route::patch('inventory/batches/{batch}', [BatchController::class, 'updateBatch'])->middleware('perm:inventory.adjust');
        Route::post('inventory/batches/{batch}/markdown', [BatchController::class, 'applyMarkdown'])->middleware('perm:inventory.adjust');
    });
    // W5.1 (D1/D2/D5 + Q0b): Server-side internal barcode 25-29 generator, legacy 890 audit, scale resolve, POS settings, price check
    Route::middleware('module:products')->group(function () {
        Route::post('catalog/barcodes/generate', [BarcodeAndScaleController::class, 'generateInternal'])->middleware('perm:catalog.manage,catalog.view');
        Route::get('catalog/barcodes/audit-890', [BarcodeAndScaleController::class, 'auditLegacy890'])->middleware('perm:catalog.manage,catalog.view');
        Route::post('catalog/barcodes/assign-bulk', [BarcodeAndScaleController::class, 'assignBulk'])->middleware('perm:catalog.manage');
    });
    Route::middleware('module:pos')->group(function () {
        Route::get('stores/{store}/pos-settings', [BarcodeAndScaleController::class, 'getPosSettings'])->middleware('perm:pos.sell,settings.view,settings.manage,catalog.view');
        Route::put('stores/{store}/pos-settings', [BarcodeAndScaleController::class, 'updatePosSettings'])->middleware('perm:settings.manage,pos.sell');
        Route::post('stores/{store}/pos/scale-resolve', [BarcodeAndScaleController::class, 'resolveScaleBarcode'])->middleware('perm:pos.sell,catalog.view');
    });
    Route::get('stores/{store}/scale/plu-export', [BarcodeAndScaleController::class, 'exportScalePlu'])->middleware(['perm:pos.sell,catalog.view,catalog.manage', 'module:pos,products']);
    Route::get('sales/{sale}/eway-bill.json', [EWayBillController::class, 'saleJson'])->whereUuid('sale')->middleware(['perm:pos.sell,orders.view,reports.export', 'module:pos,orders']);
    Route::patch('sales/{sale}/eway-bill', [EWayBillController::class, 'updateSale'])->whereUuid('sale')->middleware(['perm:pos.sell,orders.manage,settings.manage', 'module:pos,orders']);
    Route::get('stores/{store}/price-check', [BarcodeAndScaleController::class, 'priceCheck'])->middleware(['perm:pos.sell,catalog.view,inventory.view', 'module:pos,products,inventory']);
    // W5.2 (D10): Cancel in-transit stock transfer with compensating ledger return
    Route::post('stores/{store}/transfers/{transfer}/cancel', [PurchaseController::class, 'cancelTransfer'])->middleware(['perm:inventory.adjust,warehouse.manage', 'module:inventory']);
    // W5.3 (D9): 3-Way Match supplier invoices, PO Price Lock, Quote Comparison
    Route::middleware('module:purchases')->group(function () {
        Route::get('purchases/{purchase}/invoices', [ProcurementThreeWayMatchController::class, 'listInvoices'])->middleware('perm:purchases.view,purchases.manage');
        Route::post('purchases/{purchase}/invoices', [ProcurementThreeWayMatchController::class, 'storeInvoice'])->middleware(['perm:purchases.manage,purchases.create_grn', 'idempotent:purchases.invoice']);
        Route::post('purchases/{purchase}/invoices/{invoice}/pay', [ProcurementThreeWayMatchController::class, 'payInvoice'])->middleware(['perm:purchases.pay_supplier,purchases.manage', 'idempotent:purchases.invoice_pay']);
        Route::put('purchases/{purchase}/lines/{line}', [ProcurementThreeWayMatchController::class, 'updatePoLine'])->middleware('perm:purchases.manage');
        Route::get('purchases/{purchase}/quotations/compare', [ProcurementThreeWayMatchController::class, 'compareQuotations'])->middleware('perm:purchases.view,purchases.manage');
    });
    // W5.4 (D13): Cash Drawer Kick PrintJob + ZPL/TSPL Label Compiler
    Route::post('stores/{store}/cash-drawer/kick', [PrintAgentController::class, 'kickCashDrawer'])->middleware(['perm:pos.sell', 'module:pos']);
    Route::post('stores/{store}/labels/compile', [PrintAgentController::class, 'compileLabel'])->middleware(['perm:catalog.manage,catalog.view,settings.printer,pos.sell', 'module:products']);
    Route::get('stores/{store}/print-agent/status', [PrintAgentController::class, 'storeAgentStatus'])->middleware('perm:settings.printer,pos.sell,orders.view,orders.manage');
    // W5.5 / Q0a: Read-only Cloud Global Catalogue GTIN-14 Lookup API
    Route::get('catalog/cloud-lookup/{gtin}', [CatalogController::class, 'cloudLookup'])->middleware(['perm:catalog.view,catalog.manage', 'module:products']);
    Route::get('api-keys', [ApiKeyController::class, 'index'])->middleware('perm:settings.manage');
    Route::post('api-keys', [ApiKeyController::class, 'store'])->middleware('perm:settings.manage');
    Route::post('api-keys/{key}/rotate', [ApiKeyController::class, 'rotate'])->middleware('perm:settings.manage');
    Route::post('webhooks', [WebhookEndpointController::class, 'store'])->middleware('perm:settings.manage');
    Route::get('reports/sales', [SalesReportController::class, 'sales'])->middleware('perm:reports.view');
    Route::get('reports/payments', [SalesReportController::class, 'payments'])->middleware('perm:reports.view');
    Route::get('reports/customers', [SalesReportController::class, 'customers'])->middleware('perm:reports.view');
    Route::get('reports/schedules', [SalesReportController::class, 'schedules'])->middleware('perm:reports.view');
    Route::post('reports/schedules', [SalesReportController::class, 'schedule'])->middleware('perm:reports.manage');
    Route::post('reports/schedules/{schedule}/test', [SalesReportController::class, 'testSchedule'])->middleware('perm:reports.manage');
    Route::delete('reports/schedules/{schedule}', [SalesReportController::class, 'deleteSchedule'])->middleware('perm:reports.manage');
    Route::get('warehouses', [SalesReportController::class, 'warehouses'])->middleware(['perm:inventory.view,inventory.adjust,purchases.view,reports.view', 'entitlement:module.warehouse']);
    Route::get('reports/hsn', [SalesReportController::class, 'hsn'])->middleware('perm:reports.view');
    Route::get('reports/daybook', [SalesReportController::class, 'daybook'])->middleware('perm:reports.view');
    Route::middleware('feature:reports.gst_export')->group(function () {
        Route::get('reports/gst-audit-pack', [SalesReportController::class, 'gstAuditPack'])->middleware('perm:reports.export');
        Route::get('reports/gstr1/{month}', [GSTRReportController::class, 'download'])->middleware('perm:reports.export');
        Route::get('reports/gstr1/{month}/preview', [GSTRReportController::class, 'preview'])->middleware('perm:reports.export,reports.view');
        Route::get('reports/gstr3b/{month}', [GSTRReportController::class, 'gstr3b'])->middleware('perm:reports.export,reports.view');
        Route::get('reports/tally-xml', [GSTRReportController::class, 'tallyXml'])->middleware('perm:reports.export');
    });
    Route::get('reports/profit-loss', [FinancialReportController::class, 'profitAndLoss'])->middleware('perm:reports.view');
    Route::get('reports/cash-flow', [FinancialReportController::class, 'cashFlow'])->middleware('perm:reports.view');
    Route::get('reports/balance-sheet', [FinancialReportController::class, 'balanceSheet'])->middleware('perm:reports.view');
    Route::get('reports/inventory/dead-stock', [InventoryReportController::class, 'deadStock'])->middleware('perm:reports.view');
    Route::get('reports/inventory/aging', [InventoryReportController::class, 'aging'])->middleware('perm:reports.view');
    Route::get('reports/inventory/shrinkage', [InventoryReportController::class, 'shrinkage'])->middleware('perm:reports.view');
    Route::get('reports/inventory/fast-moving', [InventoryReportController::class, 'fastMoving'])->middleware('perm:reports.view');
    Route::get('reports/inventory/slow-moving', [InventoryReportController::class, 'slowMoving'])->middleware('perm:reports.view');
    Route::get('reports/staff-sales', [SalesReportController::class, 'staffSales'])->middleware('perm:reports.view');
    Route::get('reports/discounts', [SalesReportController::class, 'discounts'])->middleware('perm:reports.view');
    Route::get('reports/category-sales', [SalesReportController::class, 'categorySales'])->middleware('perm:reports.view');
    Route::get('reports/item-ledger', [SalesReportController::class, 'itemLedger'])->middleware('perm:reports.view');
    Route::get('reports/purchase-register', [SalesReportController::class, 'purchaseRegister'])->middleware('perm:reports.view');
    Route::get('reports/suppliers', [SalesReportController::class, 'suppliersReport'])->middleware('perm:reports.view');
    Route::get('reports/inactive-customers', [SalesReportController::class, 'inactiveCustomers'])->middleware('perm:reports.view');
    Route::get('reports/best-customers', [SalesReportController::class, 'bestCustomers'])->middleware('perm:reports.view');
    Route::get('reports/loyalty-points', [SalesReportController::class, 'loyaltyPointsReport'])->middleware('perm:reports.view');
    Route::get('reports/top-products', [SalesReportController::class, 'topProductsReport'])->middleware('perm:reports.view');
    Route::get('export', [SalesReportController::class, 'export'])->middleware('perm:reports.export');
    Route::get('reports/stock', [SalesReportController::class, 'stock'])->middleware('perm:reports.view');
    Route::get('reports/products', [SalesReportController::class, 'products'])->middleware('perm:reports.view');
    Route::get('reports/profit', [SalesReportController::class, 'profit'])->middleware('perm:reports.view');
    Route::get('reports/shifts', [SalesReportController::class, 'shifts'])->middleware('perm:reports.view');
    Route::get('reports/dashboard', [SalesReportController::class, 'dashboard'])->middleware('perm:reports.view,orders.view,pos.sell,inventory.view,catalog.view,customers.view,staff.attendance');
    Route::get('reports/users', [SalesReportController::class, 'usersReport'])->middleware('perm:reports.view');
    Route::get('reports/settings', [SalesReportController::class, 'reportPreferences'])->middleware('perm:reports.view');
    Route::patch('reports/settings', [SalesReportController::class, 'saveReportPreferences'])->middleware('perm:reports.manage,settings.manage');

    // Governed AI Reports (Part B1)
    Route::middleware(['module:ai_assistant', 'feature:reports.ai'])->group(function () {
        Route::post('reports/ai/run', [AiReportV2Controller::class, 'run'])->middleware(['perm:reports.view', 'throttle:ai-chat']);
        Route::get('reports/ai/suggestions', [AiReportV2Controller::class, 'suggestions'])->middleware('perm:reports.view');
        Route::get('reports/ai/saved', [AiReportV2Controller::class, 'saved'])->middleware('perm:reports.view');
        Route::post('reports/ai/saved', [AiReportV2Controller::class, 'save'])->middleware('perm:reports.manage');
        Route::delete('reports/ai/saved/{saved}', [AiReportV2Controller::class, 'deleteSaved'])->middleware('perm:reports.manage');
    });

    // Reports V2 (Rebuilt, Reconciled Reporting Suite)
    Route::get('reports/v2/payments/{type}', [ReportsV2Controller::class, 'payments'])->middleware('perm:reports.view');
    Route::get('reports/v2/cash-flow', [ReportsV2Controller::class, 'cashFlow'])->middleware('perm:reports.view');
    Route::get('reports/v2/attendance', [ReportsV2Controller::class, 'attendance'])->middleware('perm:reports.view');
    Route::get('reports/v2/profit-loss', [ReportsV2Controller::class, 'profitLoss'])->middleware('perm:reports.view');
    Route::get('reports/v2/stock', [ReportsV2Controller::class, 'stock'])->middleware('perm:reports.view');
    Route::get('reports/v2/inventory-analytics', [ReportsV2Controller::class, 'inventoryAnalytics'])->middleware('perm:reports.view,inventory.view,purchases.view');
    Route::get('reports/v2/products', [ReportsV2Controller::class, 'products'])->middleware('perm:reports.view');
    Route::get('reports/v2/expiry', [ReportsV2Controller::class, 'expiry'])->middleware('perm:reports.view,inventory.view,inventory.adjust');
    Route::get('reports/v2/pos-sales', [ReportsV2Controller::class, 'posSales'])->middleware('perm:reports.view');
    Route::get('reports/v2/sales', [ReportsV2Controller::class, 'sales'])->middleware('perm:reports.view');
    Route::get('reports/v2/profit/{dimension}', [ReportsV2Controller::class, 'profitBy'])->middleware('perm:reports.view');

    // Operating Expenses (feeds P&L and Cash Flow)
    Route::get('expense-categories', [ExpenseController::class, 'categories'])->middleware('perm:reports.view');
    Route::post('expense-categories', [ExpenseController::class, 'storeCategory'])->middleware('perm:reports.manage,settings.manage');
    Route::get('expenses', [ExpenseController::class, 'index'])->middleware('perm:reports.view');
    Route::post('expenses', [ExpenseController::class, 'store'])->middleware('perm:reports.manage,settings.manage');
    Route::delete('expenses/{expense}', [ExpenseController::class, 'destroy'])->middleware('perm:reports.manage,settings.manage');
    Route::get('reports/warehouse-ops', [SalesReportController::class, 'warehouseOps'])->middleware('perm:reports.view');
    Route::get('reports/delivery-performance', [SalesReportController::class, 'deliveryPerformance'])->middleware('perm:reports.view');
    Route::get('reports/supplier-performance', [SalesReportController::class, 'supplierPerformance'])->middleware('perm:reports.view');
    Route::get('audit', [SalesReportController::class, 'audit'])->middleware('perm:reports.view');
    Route::get('activity', [ActivityController::class, 'index'])->middleware('perm:activity.view,reports.view,settings.manage');
    Route::get('activity/export', [ActivityController::class, 'export'])->middleware('perm:activity.export,reports.export,settings.manage');
    Route::get('activity/{id}', [ActivityController::class, 'show'])->middleware('perm:activity.view,reports.view,settings.manage');

    // HRM (Human Resource Management) Routes
    Route::middleware(['module:hrm', 'entitlement:module.hrm'])->group(function () {
        Route::get('hrm/overview', [HrmController::class, 'overview'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::get('hrm/companies', [HrmController::class, 'companies'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/companies', [HrmController::class, 'storeCompany'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/companies/{company}', [HrmController::class, 'updateCompany'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/companies/{company}', [HrmController::class, 'destroyCompany'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/departments', [HrmController::class, 'departments'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/departments', [HrmController::class, 'storeDepartment'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/departments/{department}', [HrmController::class, 'updateDepartment'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/departments/{department}', [HrmController::class, 'destroyDepartment'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/designations', [HrmController::class, 'designations'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/designations', [HrmController::class, 'storeDesignation'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/designations/{designation}', [HrmController::class, 'updateDesignation'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/designations/{designation}', [HrmController::class, 'destroyDesignation'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/shifts', [HrmController::class, 'shifts'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/shifts', [HrmController::class, 'storeShift'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/shifts/{shift}', [HrmController::class, 'updateShift'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/shifts/{shift}', [HrmController::class, 'destroyShift'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/employees', [HrmController::class, 'employees'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/employees', [HrmController::class, 'storeEmployee'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/employees/{employee}', [HrmController::class, 'updateEmployee'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/employees/{employee}', [HrmController::class, 'destroyEmployee'])->middleware('perm:hrm.manage,staff.manage');
        Route::post('hrm/employees/{employee}/reset-portal-password', [HrmController::class, 'resetPortalPassword'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/attendance', [HrmController::class, 'attendance'])->middleware('perm:hrm.view,hrm.manage,staff.attendance,staff.manage');
        Route::post('hrm/attendance', [HrmController::class, 'storeAttendance'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/attendance/{punch}', [HrmController::class, 'updateAttendance'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/attendance/{punch}', [HrmController::class, 'destroyAttendance'])->middleware('perm:hrm.manage,staff.manage');
        Route::get('hrm/attendance-settings', [HrmController::class, 'attendanceSettings'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::put('hrm/attendance-settings', [HrmController::class, 'updateAttendanceSettings'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/leave-types', [HrmController::class, 'leaveTypes'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/leave-types', [HrmController::class, 'storeLeaveType'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/leave-types/{leaveType}', [HrmController::class, 'updateLeaveType'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/leave-types/{leaveType}', [HrmController::class, 'destroyLeaveType'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/leave-requests', [HrmController::class, 'leaveRequests'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/leave-requests', [HrmController::class, 'storeLeaveRequest'])->middleware('perm:hrm.manage,staff.manage');
        Route::post('hrm/leave-requests/{leaveRequest}/review', [HrmController::class, 'reviewLeaveRequest'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/holidays', [HrmController::class, 'holidays'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/holidays', [HrmController::class, 'storeHoliday'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/holidays/{holiday}', [HrmController::class, 'updateHoliday'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/holidays/{holiday}', [HrmController::class, 'destroyHoliday'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/payrolls', [HrmController::class, 'payrolls'])->middleware('perm:hrm.view,hrm.manage,staff.manage');
        Route::post('hrm/payrolls/generate', [HrmController::class, 'generatePayroll'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/payrolls/{payroll}', [HrmController::class, 'updatePayroll'])->middleware('perm:hrm.manage,staff.manage');
        Route::post('hrm/payrolls/{payroll}/mark-paid', [HrmController::class, 'markPayrollPaid'])->middleware('perm:hrm.manage,staff.manage');

        Route::get('hrm/contracts', [HrmController::class, 'contracts'])->middleware('perm:hrm.view,hrm.manage,staff.view,staff.manage');
        Route::post('hrm/contracts', [HrmController::class, 'storeContract'])->middleware('perm:hrm.manage,staff.manage');
        Route::put('hrm/contracts/{contract}', [HrmController::class, 'updateContract'])->middleware('perm:hrm.manage,staff.manage');
        Route::delete('hrm/contracts/{contract}', [HrmController::class, 'destroyContract'])->middleware('perm:hrm.manage,staff.manage');
    });

    // Tenant Support Center (Customer Inbox + Direct Super Admin Support + Forward/Escalate)
    Route::middleware('module:support')->group(function () {
        Route::get('support/tickets', [SupportTicketController::class, 'tenantIndex'])->middleware('perm:settings.view,settings.manage,orders.view,customers.view');
        Route::post('support/tickets', [SupportTicketController::class, 'tenantCreate'])->middleware('perm:settings.manage,orders.manage,customers.manage');
        Route::get('support/tickets/{ticketId}', [SupportTicketController::class, 'tenantShow'])->middleware('perm:settings.view,settings.manage,orders.view,customers.view');
        Route::post('support/tickets/{ticketId}/reply', [SupportTicketController::class, 'tenantReply'])->middleware('perm:settings.manage,orders.manage,customers.manage');
        Route::patch('support/tickets/{ticketId}', [SupportTicketController::class, 'tenantUpdate'])->middleware('perm:settings.manage,orders.manage,customers.manage');
        Route::post('support/tickets/{ticketId}/escalate', [SupportTicketController::class, 'tenantEscalate'])->middleware('perm:settings.manage,orders.manage');
        Route::post('support/ai-assist', [AiAssistantController::class, 'tenantSupportAssist'])->middleware(['perm:ai.tools', 'module:ai_assistant', 'throttle:ai-chat']);
    });
    Route::middleware('module:pos')->group(function () {
        Route::get('stores/{store}/holds', [PosHoldController::class, 'holds'])->middleware('perm:pos.sell');
        Route::post('stores/{store}/holds', [PosHoldController::class, 'park'])->middleware('perm:pos.sell');
        Route::delete('stores/{store}/holds/{hold}', [PosHoldController::class, 'releaseHold'])->middleware('perm:pos.sell');
        Route::get('pos/reports/{type}', [PosReportController::class, 'show'])->middleware('perm:pos.sell,pos.shift,reports.view');
    });
    Route::get('billing/features', [BillingController::class, 'features']);
    Route::middleware('deployment.saas')->group(function () {
        Route::get('billing', [BillingController::class, 'summary']);
        Route::get('billing/subscription', [BillingController::class, 'subscription']);
        Route::post('billing/change-plan', [BillingController::class, 'changePlan'])->middleware(['perm:settings.billing', 'idempotent:billing.change_plan']);
        Route::post('billing/initiate-checkout', [BillingController::class, 'initiateCheckout'])->middleware(['perm:settings.billing', 'idempotent:billing.checkout']);
        Route::post('billing/confirm-checkout', [BillingController::class, 'confirmCheckout'])->middleware(['perm:settings.billing', 'idempotent:billing.confirm_checkout']);
        Route::get('billing/usage', [BillingController::class, 'usage'])->middleware('perm:settings.billing');
        Route::get('billing/invoices', [BillingController::class, 'invoices'])->middleware('perm:settings.billing');
        Route::post('billing/invoices', [BillingController::class, 'issue'])->middleware(['perm:settings.billing', 'idempotent:billing.invoice']);
        Route::post('billing/utr', [BillingController::class, 'utr'])->middleware(['perm:settings.billing', 'idempotent:billing.utr']);
        Route::get('billing/invoices/{invoice}/pdf', [LegalEntityController::class, 'pdf'])->middleware('perm:settings.billing');
    });
    Route::middleware('module:online_store,marketing,pos')->group(function () {
        Route::middleware('feature:online_store.coupons')->group(function () {
            Route::get('coupons', [CouponController::class, 'index'])->middleware('perm:coupons.manage,pos.sell,storefront.manage,marketing.manage');
            Route::post('coupons', [CouponController::class, 'store'])->middleware('perm:coupons.manage');
            Route::match(['put', 'patch'], 'coupons/{id}', [CouponController::class, 'update'])->middleware('perm:coupons.manage');
            Route::post('coupons/{id}/toggle', [CouponController::class, 'toggle'])->middleware('perm:coupons.manage');
            Route::delete('coupons/{id}', [CouponController::class, 'destroy'])->middleware('perm:coupons.manage');
        });

        // Pack 2: Promotions Engine (BOGO / Buy X Get Y / Slab / Bundle / Happy Hour / Freebies)
        Route::middleware('feature:online_store.promotions')->group(function () {
            Route::get('promotions', [PromotionController::class, 'index'])->middleware('perm:coupons.manage,pos.sell,storefront.manage,marketing.manage');
            Route::get('promotions/{promotion}', [PromotionController::class, 'show'])->whereUuid('promotion')->middleware('perm:coupons.manage,pos.sell,storefront.manage,marketing.manage');
            Route::post('promotions', [PromotionController::class, 'store'])->middleware('perm:coupons.manage,marketing.manage,storefront.manage');
            Route::match(['put', 'patch'], 'promotions/{promotion}', [PromotionController::class, 'update'])->whereUuid('promotion')->middleware('perm:coupons.manage,marketing.manage,storefront.manage');
            Route::post('promotions/{promotion}/toggle', [PromotionController::class, 'toggle'])->whereUuid('promotion')->middleware('perm:coupons.manage,marketing.manage,storefront.manage');
            Route::delete('promotions/{promotion}', [PromotionController::class, 'destroy'])->whereUuid('promotion')->middleware('perm:coupons.manage,marketing.manage,storefront.manage');
        });

        // Pack 3: Multi-Branch Gift Cards / Store Credit Vouchers
        Route::middleware('feature:online_store.gift_cards')->group(function () {
            Route::get('gift-cards', [GiftCardController::class, 'index'])->middleware('perm:storefront.manage,pos.sell,coupons.manage,orders.view');
            Route::post('gift-cards', [GiftCardController::class, 'store'])->middleware('perm:storefront.manage,pos.sell,coupons.manage');
            Route::post('gift-cards/lookup', [GiftCardController::class, 'lookup'])->middleware('perm:storefront.manage,pos.sell,coupons.manage');
            Route::post('gift-cards/{card}/topup', [GiftCardController::class, 'topup'])->whereUuid('card')->middleware('perm:storefront.manage,pos.sell,coupons.manage');
            Route::post('gift-cards/{card}/cancel', [GiftCardController::class, 'cancel'])->whereUuid('card')->middleware('perm:storefront.manage,coupons.manage');
            Route::get('gift-cards/{card}/ledger', [GiftCardController::class, 'ledger'])->whereUuid('card')->middleware('perm:storefront.manage,pos.sell,coupons.manage,orders.view');
        });
    });

    // Pack 2: Verified Product Reviews & Order/Delivery Ratings Moderation
    Route::middleware('module:online_store,products')->group(function () {
        Route::get('reviews', [ProductReviewController::class, 'index'])->middleware('perm:storefront.manage,catalog.manage,orders.view,customers.view');
        Route::get('reviews/delivery', [ProductReviewController::class, 'deliveryIndex'])->middleware('perm:storefront.manage,catalog.manage,orders.view,customers.view');
        Route::patch('reviews/delivery/{feedback}', [ProductReviewController::class, 'deliveryUpdate'])->whereUuid('feedback')->middleware('perm:storefront.manage,catalog.manage,orders.manage');
        Route::delete('reviews/delivery/{feedback}', [ProductReviewController::class, 'deliveryDestroy'])->whereUuid('feedback')->middleware('perm:storefront.manage,catalog.manage,orders.manage');
        Route::patch('reviews/{review}', [ProductReviewController::class, 'update'])->whereUuid('review')->middleware('perm:storefront.manage,catalog.manage');
        Route::delete('reviews/{review}', [ProductReviewController::class, 'destroy'])->whereUuid('review')->middleware('perm:storefront.manage,catalog.manage');
    });

    Route::get('gateways', [GatewayController::class, 'index'])->middleware('perm:settings.gateways,pos.sell,storefront.manage');
    Route::match(['patch', 'put'], 'gateways/{provider}', [GatewayController::class, 'update'])->middleware('perm:settings.gateways');
    Route::put('gateways/{provider}/credentials', [GatewayController::class, 'credentials'])->middleware('perm:settings.gateways');
});
