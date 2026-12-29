import axios from 'axios';
import { AppDispatch, store } from '@/store/store';
import axiosInstance from '@/helpers/axiosInstance';
import { clearStoredSession, getStoredToken } from '@/helpers/authSession';
import { clearOfflineData } from '@/modules/offline/db';
import { userLogout } from '../slices/userSlice';
import type { IRegisterForm } from '@diplebill/core';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL;

interface ValidatedUser {
  id: string;
  email: string;
  name?: string;
  organization_id: string;
  seller_id?: string | null;
}

interface ValidateTokenResponse {
  valid: boolean;
  user?: ValidatedUser;
}

export type ValidateTokenResult =
  | {
      valid: true;
      user: ValidatedUser;
    }
  | {
      valid: false;
      user: null;
      networkError?: boolean;
    };

async function login(email: string, password: string): Promise<any> {
  const device_name = 'web';

  try {
    const response = await axios.post(`${apiBaseUrl}/v1/login`, { email, password, device_name });

    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 422) {
        return error.response.data;
      } else {
        throw new Error(error.response?.data?.message || 'Acceso Fallido');
      }
    } else {
      throw new Error('Ha ocurrido un error inesperado');
    }
  }
}

async function registerService(data: IRegisterForm): Promise<any> {
  const device_name = 'web';

  try {
    const response = await axios.post(`${apiBaseUrl}/v1/register`, { ...data, device_name });
    return response.data.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 422) {
        return error.response.data;
      } else {
        throw new Error(error.response?.data?.message || 'Acceso Fallido');
      }
    } else {
      throw new Error('Ha ocurrido un error inesperado');
    }
  }
}

async function logout(token: string) {
  try {
    await axios.post(`${apiBaseUrl}/v1/logout`, null, {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
  } catch (error) {
    if (error) {
      console.error(error);
    }
  }
}

async function validateToken(token: string): Promise<ValidateTokenResult> {
  try {
    const res = await axiosInstance.get<ValidateTokenResponse>('/v1/validateToken', {
      timeout: 12000,
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (res.data.valid && res.data.user) {
      return {
        valid: true,
        user: res.data.user
      };
    }

    return {
      valid: false,
      user: null
    };
  } catch (error) {
    return {
      valid: false,
      user: null,
      // Sin respuesta del servidor = error de red: el token no es inválido,
      // simplemente no se pudo verificar (permite el arranque offline).
      networkError: axios.isAxiosError(error) && !error.response
    };
  }
}

async function sellerLoginService(storeId: string, code: string, pin: string): Promise<any> {
  try {
    const response = await axiosInstance.post('/v1/sellers/seller-login', {
      store_id: storeId,
      code,
      pin
    });
    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 422) {
        return error.response.data;
      } else {
        throw new Error(error.response?.data?.message || 'Acceso Fallido');
      }
    } else {
      throw new Error('Ha ocurrido un error inesperado');
    }
  }
}

async function verifyOwnerPassword(email: string, password: string): Promise<boolean> {
  try {
    const res = await login(email, password);
    return !!(res && !res.message && res.token);
  } catch {
    return false;
  }
}

async function sendPasswordResetCode(email: string): Promise<any> {
  try {
    const response = await axios.post(`${apiBaseUrl}/v1/forgot-password`, { email });
    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      throw new Error(
        error.response?.data?.message || 'Error al solicitar el código de recuperación.'
      );
    }
    throw new Error('Ha ocurrido un error inesperado');
  }
}

async function resetPasswordWithCode(data: {
  email: string;
  code: string;
  password?: string;
  password_confirmation?: string;
}): Promise<any> {
  try {
    const response = await axios.post(`${apiBaseUrl}/v1/reset-password`, data);
    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      throw new Error(error.response?.data?.message || 'Error al restablecer la contraseña.');
    }
    throw new Error('Ha ocurrido un error inesperado');
  }
}

async function loginWithGoogle(token: string): Promise<any> {
  const device_name = 'web';
  try {
    const response = await axios.post(`${apiBaseUrl}/v1/auth/google`, { token, device_name });
    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      throw new Error(error.response?.data?.message || 'Error de autenticación con Google.');
    }
    throw new Error('Ha ocurrido un error inesperado');
  }
}

async function updateAccountPassword(data: {
  current_password?: string;
  password?: string;
  password_confirmation?: string;
}): Promise<any> {
  const response = await axiosInstance.put('/v1/user/password', data);
  return response.data;
}

async function claimMagicLinkService(token: string, deviceName?: string): Promise<any> {
  const device_name = deviceName || 'Terminal POS';
  try {
    const response = await axios.post(`${apiBaseUrl}/v1/terminals/claim-link`, {
      token,
      device_name
    });
    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 422 || error.response?.status === 403) {
        return error.response.data;
      } else {
        throw new Error(
          error.response?.data?.message || 'Error al validar el enlace de activación'
        );
      }
    } else {
      throw new Error('Ha ocurrido un error inesperado al activar la terminal');
    }
  }
}

export {
  login,
  logout,
  registerService,
  validateToken,
  sellerLoginService,
  verifyOwnerPassword,
  sendPasswordResetCode,
  resetPasswordWithCode,
  loginWithGoogle,
  updateAccountPassword,
  claimMagicLinkService
};

export const performLogout = () => async (dispatch: AppDispatch) => {
  try {
    const token = store.getState().userSlice.token || getStoredToken();
    if (token) {
      await logout(token);
    }
  } catch {
    // Ignore errors during logout
  }

  clearStoredSession();
  // SEGURIDAD: limpiar los datos cacheados (catálogo/clientes PII + auth_snapshot
  // con el token) para que la siguiente sesión en una terminal compartida no los
  // lea. Preserva ventas offline no sincronizadas. Fire-and-forget.
  void clearOfflineData();
  dispatch(userLogout());
};
