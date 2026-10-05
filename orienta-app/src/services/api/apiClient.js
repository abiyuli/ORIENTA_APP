import axios from 'axios';
import { API_CONFIG } from '../../config/apiConfig';

const apiClient = axios.create({
  baseURL: API_CONFIG.baseURL,
  timeout: API_CONFIG.timeoutMs,
  headers: { 'Content-Type': 'application/json' },
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error('[API]', error.message);
    return Promise.reject(error);
  }
);

export default apiClient;
