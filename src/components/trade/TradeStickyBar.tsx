import { CheckCircle2 } from 'lucide-react';
import './TradeStickyBar.css';

interface TradeStickyBarProps {
    count: number;
    totalKg: number;
    avgKg: number;
    extraLabel?: string;
    extraVariant?: 'info' | 'warning' | 'danger' | 'success';
    confirmLabel: string;
    loadingLabel?: string;
    onConfirm: () => void;
    disabled?: boolean;
    loading?: boolean;
    variant?: 'primary' | 'danger';
}

export default function TradeStickyBar({
    count,
    totalKg,
    avgKg,
    extraLabel,
    extraVariant = 'info',
    confirmLabel,
    loadingLabel = 'Procesando...',
    onConfirm,
    disabled = false,
    loading = false,
    variant = 'primary',
}: TradeStickyBarProps) {
    if (count === 0) return null;

    return (
        <div className="trade-sticky-bar" role="region" aria-label="Resumen de operación">
            <div className="trade-sticky-metrics">
                <div className="trade-sticky-stat">
                    <span className="trade-sticky-stat-label">Cabezas</span>
                    <span className="trade-sticky-stat-value">{count}</span>
                </div>
                <div className="trade-sticky-stat">
                    <span className="trade-sticky-stat-label">Total</span>
                    <span className="trade-sticky-stat-value">{Math.round(totalKg).toLocaleString('es-CO')} kg</span>
                </div>
                <div className="trade-sticky-stat trade-sticky-stat--avg">
                    <span className="trade-sticky-stat-label">Promedio</span>
                    <span className="trade-sticky-stat-value">{avgKg.toFixed(1)} kg</span>
                </div>
                {extraLabel && (
                    <span className={`trade-sticky-extra trade-sticky-extra--${extraVariant}`}>
                        {extraLabel}
                    </span>
                )}
            </div>

            <button
                type="button"
                onClick={onConfirm}
                disabled={disabled || loading}
                className={`trade-sticky-action${variant === 'danger' ? ' trade-sticky-action--danger' : ''}`}
            >
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>{loading ? loadingLabel : confirmLabel}</span>
            </button>
        </div>
    );
}
