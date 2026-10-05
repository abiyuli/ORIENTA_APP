export interface Station {
  id: string;
  name: string;
  distance: number;
  lines: string[];
}

export interface Coords {
  latitude: number;
  longitude: number;
  timestamp: number;
}

export interface Trip {
  id: string;
  route: string;
  originStation: string;
  destinationStation: string;
  date: number;
}
