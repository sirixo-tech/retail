<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Warehouse Checklists, Cycle Counts & Shift Handovers (RS-091, RS-094)
        if (! Schema::hasTable('warehouse_checklists')) {
            Schema::create('warehouse_checklists', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('user_id')->nullable()->index();
                $table->string('checklist_type', 40)->default('opening'); // opening, closing, shift_handover, cycle_count
                $table->string('shift_label', 80)->nullable();
                $table->json('items_json')->nullable();
                $table->text('notes')->nullable();
                $table->string('status', 32)->default('completed');
                $table->timestamp('completed_at')->nullable();
                $table->timestamps();
            });
        }

        // 2. Supplier Master Extensions & External Supplier Product Mapping (RS-055, RS-062..RS-064)
        if (Schema::hasTable('suppliers')) {
            Schema::table('suppliers', function (Blueprint $table) {
                if (! Schema::hasColumn('suppliers', 'supplier_type')) {
                    $table->string('supplier_type', 40)->default('distributor');
                }
                if (! Schema::hasColumn('suppliers', 'onboarding_status')) {
                    $table->string('onboarding_status', 40)->default('active');
                }
                if (! Schema::hasColumn('suppliers', 'credit_limit_paise')) {
                    $table->bigInteger('credit_limit_paise')->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'payment_terms')) {
                    $table->string('payment_terms', 120)->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'lead_time_days')) {
                    $table->integer('lead_time_days')->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'moq_note')) {
                    $table->string('moq_note', 160)->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'kyc_document_ref')) {
                    $table->string('kyc_document_ref', 180)->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'portal_token')) {
                    $table->string('portal_token', 64)->nullable()->unique();
                }
            });
        }

        if (! Schema::hasTable('supplier_products')) {
            Schema::create('supplier_products', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('supplier_id')->index();
                $table->uuid('store_item_id')->index();
                $table->string('supplier_sku', 80)->nullable();
                $table->bigInteger('purchase_price_paise')->nullable();
                $table->integer('lead_time_days')->nullable();
                $table->decimal('moq', 12, 3)->nullable();
                $table->boolean('is_preferred')->default(false);
                $table->timestamps();
                $table->unique(['supplier_id', 'store_item_id']);
            });
        }

        // 3. Human Resource Management (HRM) Schema & Staff Portal
        if (! Schema::hasTable('hrm_companies')) {
            Schema::create('hrm_companies', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name', 160);
                $table->string('phone', 32)->nullable();
                $table->string('email', 160)->nullable();
                $table->string('country', 100)->nullable();
                $table->string('city', 100)->nullable();
                $table->text('address')->nullable();
                $table->string('registration_no', 100)->nullable();
                $table->string('status', 32)->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_departments')) {
            Schema::create('hrm_departments', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('company_id')->nullable()->index();
                $table->string('name', 120);
                $table->string('code', 40)->nullable();
                $table->uuid('head_employee_id')->nullable();
                $table->text('description')->nullable();
                $table->string('status', 32)->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_designations')) {
            Schema::create('hrm_designations', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('company_id')->nullable()->index();
                $table->uuid('department_id')->nullable()->index();
                $table->string('name', 120);
                $table->text('description')->nullable();
                $table->string('status', 32)->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_office_shifts')) {
            Schema::create('hrm_office_shifts', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('company_id')->nullable()->index();
                $table->string('name', 120);
                $table->string('start_time', 16)->default('09:00');
                $table->string('end_time', 16)->default('18:00');
                $table->integer('grace_minutes')->default(15);
                $table->json('weekly_schedule')->nullable();
                $table->string('status', 32)->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_employees')) {
            Schema::create('hrm_employees', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('user_id')->index();
                $table->string('employee_code', 40)->index();
                $table->string('first_name', 80);
                $table->string('last_name', 80)->nullable();
                $table->string('email', 180)->index();
                $table->string('phone', 32)->nullable();
                $table->date('date_of_birth');
                $table->string('gender', 24)->nullable();
                $table->date('joining_date')->nullable();
                $table->uuid('company_id')->nullable()->index();
                $table->uuid('department_id')->nullable()->index();
                $table->uuid('designation_id')->nullable()->index();
                $table->uuid('office_shift_id')->nullable()->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('role_name', 60)->default('cashier');
                $table->string('employment_type', 32)->default('full_time');
                $table->bigInteger('base_salary_paise')->default(0);
                $table->text('address')->nullable();
                $table->string('emergency_contact_name', 120)->nullable();
                $table->string('emergency_contact_phone', 32)->nullable();
                $table->string('bank_name', 120)->nullable();
                $table->string('bank_account_no', 64)->nullable();
                $table->string('bank_ifsc', 32)->nullable();
                $table->string('gov_id_number', 80)->nullable();
                $table->string('portal_password_hash');
                $table->boolean('portal_password_changed')->default(false);
                $table->boolean('portal_enabled')->default(true);
                $table->string('status', 32)->default('active');
                $table->timestamps();
                $table->unique(['tenant_id', 'email']);
                $table->unique(['tenant_id', 'employee_code']);
            });
        }

        if (! Schema::hasTable('hrm_leave_types')) {
            Schema::create('hrm_leave_types', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name', 80);
                $table->string('code', 32)->nullable();
                $table->integer('days_per_year')->default(12);
                $table->boolean('is_paid')->default(true);
                $table->text('description')->nullable();
                $table->string('status', 32)->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_leave_requests')) {
            Schema::create('hrm_leave_requests', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('employee_id')->index();
                $table->uuid('user_id')->index();
                $table->uuid('leave_type_id')->index();
                $table->date('start_date');
                $table->date('end_date');
                $table->decimal('total_days', 5, 1)->default(1);
                $table->boolean('is_half_day')->default(false);
                $table->text('reason')->nullable();
                $table->string('status', 32)->default('pending'); // pending, approved, rejected, cancelled
                $table->uuid('reviewed_by')->nullable();
                $table->timestamp('reviewed_at')->nullable();
                $table->text('review_note')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_holidays')) {
            Schema::create('hrm_holidays', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('company_id')->nullable()->index();
                $table->string('title', 160);
                $table->date('start_date');
                $table->date('end_date');
                $table->boolean('is_optional')->default(false);
                $table->text('description')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('hrm_payrolls')) {
            Schema::create('hrm_payrolls', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('employee_id')->index();
                $table->uuid('user_id')->index();
                $table->string('pay_month', 7)->index(); // YYYY-MM
                $table->integer('working_days')->default(26);
                $table->decimal('present_days', 5, 1)->default(0);
                $table->decimal('leave_days', 5, 1)->default(0);
                $table->decimal('unpaid_leave_days', 5, 1)->default(0);
                $table->bigInteger('base_salary_paise')->default(0);
                $table->bigInteger('allowances_paise')->default(0);
                $table->bigInteger('bonus_paise')->default(0);
                $table->bigInteger('deductions_paise')->default(0);
                $table->bigInteger('unpaid_leave_deduction_paise')->default(0);
                $table->bigInteger('net_pay_paise')->default(0);
                $table->string('payment_method', 40)->nullable();
                $table->string('payment_reference', 120)->nullable();
                $table->string('status', 32)->default('draft'); // draft, approved, paid
                $table->timestamp('paid_at')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();
                $table->unique(['tenant_id', 'employee_id', 'pay_month']);
            });
        }

        if (! Schema::hasTable('hrm_contracts')) {
            Schema::create('hrm_contracts', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('employee_id')->index();
                $table->uuid('user_id')->index();
                $table->string('contract_number', 60)->index();
                $table->string('title', 160);
                $table->string('contract_type', 40)->default('permanent'); // permanent, fixed_term, probation, part_time, consultant
                $table->date('start_date');
                $table->date('end_date')->nullable();
                $table->bigInteger('compensation_paise')->default(0);
                $table->text('terms')->nullable();
                $table->string('document_url', 500)->nullable();
                $table->string('status', 32)->default('active'); // active, expiring, expired, terminated
                $table->timestamps();
            });
        }

        if (Schema::hasTable('attendance_punches')) {
            Schema::table('attendance_punches', function (Blueprint $table) {
                if (! Schema::hasColumn('attendance_punches', 'employee_id')) {
                    $table->uuid('employee_id')->nullable()->index();
                }
                if (! Schema::hasColumn('attendance_punches', 'office_shift_id')) {
                    $table->uuid('office_shift_id')->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'work_date')) {
                    $table->date('work_date')->nullable()->index();
                }
                if (! Schema::hasColumn('attendance_punches', 'status')) {
                    $table->string('status', 32)->default('present');
                }
                if (! Schema::hasColumn('attendance_punches', 'notes')) {
                    $table->string('notes', 255)->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'source')) {
                    $table->string('source', 32)->default('console');
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('hrm_contracts');
        Schema::dropIfExists('hrm_payrolls');
        Schema::dropIfExists('hrm_holidays');
        Schema::dropIfExists('hrm_leave_requests');
        Schema::dropIfExists('hrm_leave_types');
        Schema::dropIfExists('hrm_employees');
        Schema::dropIfExists('hrm_office_shifts');
        Schema::dropIfExists('hrm_designations');
        Schema::dropIfExists('hrm_departments');
        Schema::dropIfExists('hrm_companies');
        Schema::dropIfExists('supplier_products');
        Schema::dropIfExists('warehouse_checklists');
    }
};
