<?php

namespace App\Modules\Printing\Enums;

enum PrinterType: string
{
    case THERMAL_58MM = 'thermal_58mm';
    case THERMAL_80MM = 'thermal_80mm';
    case LABEL = 'label';
    case DOT_MATRIX = 'dot_matrix';
    case A4 = 'a4';
}
