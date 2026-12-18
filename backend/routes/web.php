<?php

use App\Http\Controllers\WellKnownController;
use App\Modules\Audit\Http\Controllers\HealthController;
use Illuminate\Support\Facades\Route;

Route::get('/', [HealthController::class, 'apiInfo']);

Route::get('/login', [HealthController::class, 'unauthenticated'])->name('login');

Route::get('/health/live', [HealthController::class, 'live']);
Route::get('/health/ready', [HealthController::class, 'ready']);
Route::get('/health', [HealthController::class, 'check']);

Route::get('/.well-known/apple-app-site-association', [WellKnownController::class, 'appleAppSiteAssociation']);
Route::get('/.well-known/assetlinks.json', [WellKnownController::class, 'androidAssetLinks']);
