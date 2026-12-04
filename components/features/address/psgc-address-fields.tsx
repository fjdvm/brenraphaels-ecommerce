"use client";

import { useCallback, useEffect, useId, useState } from "react";

import { fieldClass, fieldLabelClass } from "@/components/ui/field-styles";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DEFAULT_COUNTRY, type PsgcOption } from "@/lib/psgc";
import { trackedFetch } from "@/lib/loading-bar/store";

type Level = "region" | "province" | "city" | "barangay";
export type PsgcQuery = { level: Level; region?: string; province?: string; city?: string };
export type LoadOptions = (query: PsgcQuery) => Promise<PsgcOption[]>;

const cache = new Map<string, PsgcOption[]>();

/** Loads one list from the app, remembering it so a list already seen shows at once. */
export const fetchPsgcOptions: LoadOptions = async (query) => {
  const key = new URLSearchParams(Object.entries(query) as [string, string][]).toString();
  const hit = cache.get(key);
  if (hit) return hit;
  const response = await trackedFetch(`/api/psgc?${key}`);
  if (!response.ok) throw new Error("The address list could not be loaded.");
  const { options } = (await response.json()) as { options: PsgcOption[] };
  cache.set(key, options);
  return options;
};

type Lists = Record<Level, PsgcOption[] | null>;
const NONE: Lists = { region: null, province: null, city: null, barangay: null };
type Picked = Record<Level, string>;
const EMPTY: Picked = { region: "", province: "", city: "", barangay: "" };

/** Choices to fill in at once, e.g. from the Customer's location: as deep as known, each level checked against its list. */
export type PsgcFill = { regionCode?: string; provinceCode?: string; cityCode?: string; barangayCode?: string };

/**
 * Region, Province, City and Barangay dropdowns that narrow one another (the same PSGC list as CREOMS).
 * The form posts the chosen codes as `regionCode`, `provinceCode`, `cityCode` and `barangayCode`; the server
 * checks they belong together. Country is always Philippines and is posted as a hidden `country` field; the form shows it as text.
 * A new `fill` object fills the dropdowns; a later choice by hand still clears the levels below it.
 */
export function PsgcAddressFields({
  errors = {},
  loadOptions = fetchPsgcOptions,
  fill,
}: {
  errors?: Record<string, string[] | undefined>;
  loadOptions?: LoadOptions;
  fill?: PsgcFill;
}) {
  const [picked, setPicked] = useState<Picked>(EMPTY);
  const [lists, setLists] = useState<Lists>(NONE);
  const [failed, setFailed] = useState(false);
  // The fill being applied. A new `fill` replaces it; a choice by hand drops it, which stops it loading further.
  const [seenFill, setSeenFill] = useState(fill);
  const [applying, setApplying] = useState(fill);
  if (fill !== seenFill) {
    setSeenFill(fill);
    setApplying(fill);
  }
  const ids = { region: useId(), province: useId(), city: useId(), barangay: useId() };

  const load = useCallback(
    (query: PsgcQuery, then?: (options: PsgcOption[]) => void) => {
      setFailed(false);
      loadOptions(query).then(
        (options) => {
          setLists((l) => ({ ...l, [query.level]: options }));
          then?.(options);
        },
        () => setFailed(true),
      );
    },
    [loadOptions],
  );

  useEffect(() => {
    loadOptions({ level: "region" }).then(
      (options) => setLists((l) => ({ ...l, region: options })),
      () => setFailed(true),
    );
  }, [loadOptions]);

  useEffect(() => {
    if (!applying?.regionCode) return;
    let cancelled = false;
    const current = () => !cancelled;
    const { regionCode: region, provinceCode, cityCode, barangayCode } = applying;
    const pick = (options: PsgcOption[], code?: string) => options.some((o) => o.code === code) ? code! : options.length === 1 ? options[0].code : "";
    void (async () => {
      setPicked({ ...EMPTY, region });
      setLists((l) => ({ ...l, province: null, city: null, barangay: null }));
      const provinces = await loadOptions({ level: "province", region });
      if (!current()) return;
      const province = pick(provinces, provinceCode);
      setLists((l) => ({ ...l, province: provinces }));
      setPicked((p) => ({ ...p, province }));
      if (!province) return;
      const cities = await loadOptions({ level: "city", region, province });
      if (!current()) return;
      const city = pick(cities, cityCode);
      setLists((l) => ({ ...l, city: cities }));
      setPicked((p) => ({ ...p, city }));
      if (!city) return;
      const barangays = await loadOptions({ level: "barangay", region, city });
      if (!current()) return;
      setLists((l) => ({ ...l, barangay: barangays }));
      setPicked((p) => ({ ...p, barangay: barangays.some((b) => b.code === barangayCode) ? barangayCode! : "" }));
    })().catch(() => { if (current()) setFailed(true); });
    return () => { cancelled = true; };
  }, [applying, loadOptions]);

  const chooseRegion = (region: string) => {
    setApplying(undefined);
    setPicked({ ...EMPTY, region });
    setLists((l) => ({ ...l, province: null, city: null, barangay: null }));
    if (!region) return;
    load({ level: "province", region }, (options) => {
      // Metro Manila has only independent cities, so there is no Province to choose.
      if (options.length === 1) chooseProvince(options[0].code, region);
    });
  };
  const chooseProvince = (province: string, region = picked.region) => {
    setApplying(undefined);
    setPicked({ ...EMPTY, region, province });
    setLists((l) => ({ ...l, city: null, barangay: null }));
    if (province) load({ level: "city", region, province });
  };
  const chooseCity = (city: string) => {
    setApplying(undefined);
    setPicked((p) => ({ ...p, city, barangay: "" }));
    setLists((l) => ({ ...l, barangay: null }));
    if (city) load({ level: "barangay", region: picked.region, city });
  };

  const select = (level: Level, label: string, name: string, disabled: boolean, onPick: (code: string) => void, error?: string) => {
    const options = lists[level];
    const loading = options === null && !disabled;
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids[level]} required className={fieldLabelClass}>{label}</Label>
        <Select
          id={ids[level]}
          className={fieldClass}
          name={name}
          value={picked[level]}
          required
          disabled={disabled || loading}
          aria-invalid={Boolean(error)}
          onChange={(event) => onPick(event.target.value)}
        >
          <option value="">{loading ? "Loading…" : `Choose ${label.toLowerCase()}`}</option>
          {(options ?? []).map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
        </Select>
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    );
  };

  const message = errors.address?.[0];
  return (
    <>
      <input name="country" type="hidden" value={DEFAULT_COUNTRY} />
      {select("region", "Region", "regionCode", false, chooseRegion, errors.regionCode?.[0])}
      {select("province", "Province", "provinceCode", !picked.region, (c) => chooseProvince(c), errors.provinceCode?.[0])}
      {select("city", "City", "cityCode", !picked.province, chooseCity, errors.cityCode?.[0])}
      {select("barangay", "Barangay", "barangayCode", !picked.city, (barangay) => setPicked((p) => ({ ...p, barangay })), errors.barangayCode?.[0])}
      {message ? <p className="text-sm text-red-700 sm:col-span-2" role="alert">{message}</p> : null}
      {failed ? <p className="text-sm text-red-700 sm:col-span-2" role="alert">We couldn&apos;t load the address list. Please try again.</p> : null}
    </>
  );
}
