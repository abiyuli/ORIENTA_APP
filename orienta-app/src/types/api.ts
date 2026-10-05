import { Station } from './models';

export interface NearestStationRequest {
  lat: number;
  lng: number;
}

export interface NearestStationResponse {
  station: Station;
}

export interface RoutesResponse {
  routes: Array<{
    id: string;
    name: string;
    line: string;
    stops: string[];
  }>;
}
