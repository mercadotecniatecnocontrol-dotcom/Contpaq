import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useFiscal } from '../context/FiscalContext';

/** Pantalla que aparece cuando la cuenta tiene una contraseña temporal: hay que cambiarla para continuar. */
export const CambiarPasswordObligatorio: React.FC = () => {
  const { authUser, changePassword, logout } = useFiscal();
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (nueva.length < 10 || !/[A-Za-z]/.test(nueva) || !/\d/.test(nueva)) {
      setError('La nueva contraseña debe tener al menos 10 caracteres, con letras y números.');
      return;
    }
    if (nueva !== confirmar) {
      setError('La confirmación no coincide con la nueva contraseña.');
      return;
    }
    setEnviando(true);
    const r = await changePassword({ currentPassword: actual, newPassword: nueva });
    setEnviando(false);
    if (!r.ok) setError(r.error || 'No se pudo cambiar la contraseña.');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <form onSubmit={enviar} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-xs shadow-sm">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-[#0e4b85]" />
          <h1 className="text-base font-bold text-slate-900">Cambia tu contraseña</h1>
        </div>
        <p className="mt-2 text-slate-600">
          Hola{authUser?.nombre ? `, ${authUser.nombre}` : ''}. Entraste con una contraseña temporal; crea una propia para
          continuar.
        </p>
        <label className="mt-4 block font-semibold text-slate-700">Contraseña temporal</label>
        <input
          type="password"
          autoComplete="current-password"
          required
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 focus:border-blue-500 focus:outline-none"
        />
        <label className="mt-3 block font-semibold text-slate-700">Nueva contraseña</label>
        <input
          type="password"
          autoComplete="new-password"
          required
          value={nueva}
          onChange={(e) => setNueva(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 focus:border-blue-500 focus:outline-none"
        />
        <label className="mt-3 block font-semibold text-slate-700">Confirmar nueva contraseña</label>
        <input
          type="password"
          autoComplete="new-password"
          required
          value={confirmar}
          onChange={(e) => setConfirmar(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 focus:border-blue-500 focus:outline-none"
        />
        <p className="mt-2 text-[11px] text-slate-500">Mínimo 10 caracteres, con letras y al menos un número.</p>
        {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Salir
          </button>
          <button
            type="submit"
            disabled={enviando}
            className="rounded-xl bg-[#0e4b85] px-4 py-2 font-semibold text-white hover:bg-[#0b3c6c] disabled:opacity-50 cursor-pointer"
          >
            {enviando ? 'Guardando…' : 'Guardar y entrar'}
          </button>
        </div>
      </form>
    </div>
  );
};
