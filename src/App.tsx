import React, { useState, useEffect, useMemo } from "react"

import type {
  Car,
  BookingRecord,
  BookingState,
  CustomerInfo,
  DriverInfo,
  PaymentInfo,
  FilterState,
  VehicleType,
  ViewMode,
  CustomerUser,
  ConditionPin,
  DeliveryCoordinates,
} from "./types"

import { api } from "./services/api"
import { CARS } from "./data/cars"

import Header from "./components/Header"

import Footer from "./components/Footer"

import HomeView from "./views/HomeView"

import ListingView from "./views/ListingView"

import CarDetailView from "./views/CarDetailView"

import CheckoutView from "./views/CheckoutView"

import ConfirmationModal from "./views/ConfirmationModal"

import AdminView from "./views/AdminView"

import AdminLoginModal from "./components/AdminLoginModal"

import AdminLoginGate from "./components/AdminLoginGate"

import MyBookingsView from "./views/MyBookingsView"

import CompareView from "./views/CompareView"

import AuthView from "./views/AuthView"

import AboutView from "./views/AboutView"

import ContactView from "./views/ContactView"

import WhatsAppSupportFAB from "./components/WhatsAppSupportFAB"
import CarEntranceAnimation from "./components/CarEntranceAnimation"
import ForgotPasswordModal from "./components/ForgotPasswordModal"

function getUpcomingFormattedDate(daysAhead: number): string {
  const d = new Date()

  d.setDate(d.getDate() + daysAhead)

  return d.toLocaleDateString("en-US", {
    month: "short",

    day: "numeric",

    year: "numeric",
  })
}

export default function App() {
  // Customer Authentication Profile State with localStorage persistence

  const [currentUser, setCurrentUser] = useState<CustomerUser | null>(() => {
    try {
      const token =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("motorly_customer_token")
          : null
      if (!token) return null
      const saved = localStorage.getItem("motorly_customer_user")
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })

  // Admin Authentication State with localStorage token persistence

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(
    () => {
      return Boolean(localStorage.getItem("motorly_admin_token"))
    },
  )

  // Cinematic Entrance Animation State (Keka-style brand intro)
  const [showEntrance, setShowEntrance] = useState<boolean>(() => {
    try {
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search)
        if (params.get("intro") === "1") return true
        if (params.get("intro") === "0") return false
        if (window.location.pathname.startsWith("/admin")) return false
        return !sessionStorage.getItem("motorly_intro_completed")
      }
      return false
    } catch {
      return false
    }
  })

  useEffect(() => {
    if (typeof window !== "undefined") {
      ;(window as any).__replayMotorlyIntro = () => setShowEntrance(true)
    }
  }, [])

  // Current View State with persistent reload restore + dedicated /admin URL routing

  const [currentView, setCurrentView] = useState<ViewMode>(() => {
    try {
      const validViews: ViewMode[] = [
        "home",
        "listing",
        "detail",
        "checkout",
        "admin",
        "my-bookings",
        "compare",
        "auth",
        "about",
        "contact",
      ]

      if (typeof window !== "undefined") {
        const pathname = window.location.pathname.toLowerCase()

        if (
          pathname === "/admin" ||
          pathname.startsWith("/admin/") ||
          pathname.startsWith("/admin")
        ) {
          return "admin"
        }

        const params = new URLSearchParams(window.location.search)
        const viewFromParam = params.get("view") as ViewMode | null

        if (viewFromParam && validViews.includes(viewFromParam)) {
          return viewFromParam
        }

        if (params.get("bookingId")) {
          return "admin"
        }
      }

      // Restore from persistent cache (localStorage)
      const saved = typeof localStorage !== "undefined"
        ? (localStorage.getItem("motorly_current_view") as ViewMode | null)
        : null

      if (saved && validViews.includes(saved)) {
        return saved
      }
    } catch {}

    return "home"
  })

  // Direct Deep Link Support (e.g. ?view=admin&bookingId=MTR-XXXXXX)

    const handleClearTargetBooking = () => {
    setTargetBookingId(null)
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href)
        url.searchParams.delete("bookingId")
        window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""))
      } catch {}
    }
  }

  const [targetBookingId, setTargetBookingId] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search)

      return params.get("bookingId")
    } catch {
      return null
    }
  })

  const [resetTokenParam, setResetTokenParam] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      return params.get("resetToken")
    } catch {
      return null
    }
  })

  const [resetEmailParam, setResetEmailParam] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      return params.get("email")
    } catch {
      return null
    }
  })

  const handleClearResetToken = () => {
    setResetTokenParam(null)
    setResetEmailParam(null)
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href)
        url.searchParams.delete("resetToken")
        url.searchParams.delete("email")
        window.history.replaceState(
          null,
          "",
          url.pathname + (url.search ? url.search : ""),
        )
      } catch {}
    }
  }

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const pathname = window.location.pathname.toLowerCase()

        const params = new URLSearchParams(window.location.search)

        const bId = params.get("bookingId")
        const carFromParam = params.get("car") || params.get("carId")
        if (carFromParam) {
          setSelectedCarId(carFromParam)
          try {
            localStorage.setItem("motorly_selected_car_id", carFromParam)
          } catch {}
          setBookingState((prev) => ({ ...prev, carId: carFromParam }))
        }

        const viewFromParam = params.get("view") as ViewMode | null
        const validViews: ViewMode[] = [
          "home",
          "listing",
          "detail",
          "checkout",
          "admin",
          "my-bookings",
          "compare",
          "auth",
          "about",
          "contact",
        ]

        if (
          pathname === "/admin" ||
          pathname.startsWith("/admin/") ||
          pathname.startsWith("/admin")
        ) {
          setCurrentView("admin")

          if (bId) setTargetBookingId(bId)
        } else if (bId) {
          setTargetBookingId(bId)

          setCurrentView("admin")
        } else if (viewFromParam && validViews.includes(viewFromParam)) {
          setCurrentView(viewFromParam)
        }
      }
    } catch {}
  }, [])

  // Listen for browser forward/back buttons (popstate)

  useEffect(() => {
    const handlePopState = () => {
      if (typeof window === "undefined") return

      const pathname = window.location.pathname.toLowerCase()

      if (pathname === "/admin" || pathname.startsWith("/admin")) {
        setCurrentView("admin")

        return
      }

      const params = new URLSearchParams(window.location.search)

      const v = params.get("view") as ViewMode || "home"
      const carFromUrl = params.get("car") || params.get("carId")
      if (carFromUrl) {
        setSelectedCarId(carFromUrl)
        try {
          localStorage.setItem("motorly_selected_car_id", carFromUrl)
        } catch {}
        setBookingState((prev) => ({ ...prev, carId: carFromUrl }))
      }

      setCurrentView(v)
    }

    window.addEventListener("popstate", handlePopState)

    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  const [authInitialTab, setAuthInitialTab] = useState<"customer" | "admin">(
    "customer",
  )

  const [authReturnView, setAuthReturnView] = useState<ViewMode>("home")

  const [selectedCarId, setSelectedCarId] = useState<string>(() => {
    try {
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search)
        const carFromParam = params.get("car") || params.get("carId")
        if (carFromParam) return carFromParam
      }
    } catch {}
    return localStorage.getItem("motorly_selected_car_id") || ""
  })


  // Persist currentView to localStorage and keep browser URL search params synchronized
  useEffect(() => {
    try {
      localStorage.setItem("motorly_current_view", currentView)
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href)
        if (currentView === "home") {
          url.searchParams.delete("view")
          if (url.pathname === "/admin") {
            window.history.replaceState(null, "", "/" + (url.search ? url.search : ""))
          } else {
            window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""))
          }
        } else if (currentView === "admin") {
          url.searchParams.set("view", "admin")
          window.history.replaceState(null, "", url.toString())
        } else if (currentView === "detail" && selectedCarId) {
          url.searchParams.set("view", "detail")
          url.searchParams.set("car", selectedCarId)
          window.history.replaceState(null, "", url.toString())
        } else if (currentView === "checkout" && selectedCarId) {
          url.searchParams.set("view", "checkout")
          url.searchParams.set("car", selectedCarId)
          window.history.replaceState(null, "", url.toString())
        } else {
          url.searchParams.set("view", currentView)
          window.history.replaceState(null, "", url.toString())
        }
      }
    } catch {}
  }, [currentView, selectedCarId])


  const [favorites, setFavorites] = useState<string[]>([])

  const [compareIds, setCompareIds] = useState<string[]>([])

  // Dynamic Fleet State (strictly synced with database)

  const [cars, setCars] = useState<Car[]>(CARS)

  // Dynamic Bookings State (strictly synced with database)

  const [bookings, setBookings] = useState<BookingRecord[]>([])

  // Immediately purge any stale client cache from older mock/demo sessions

  useEffect(() => {
    try {
      localStorage.removeItem("motorly_cached_cars")

      localStorage.removeItem("motorly_cached_bookings")
    } catch {}
  }, [])

  // Admin Authentication Modal State

  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false)

  const [isBackendConnected, setIsBackendConnected] = useState(false)

  // Booking parameters matching reference design with dynamic upcoming dates

  const [bookingState, setBookingState] = useState<BookingState>({
    carId: "",

    pickupLocation: "Main Garage Facility",

    pickupDate: getUpcomingFormattedDate(2),

    pickupTime: "10:00 AM",

    returnLocation: "Main Garage Facility",

    returnDate: getUpcomingFormattedDate(5),

    returnTime: "10:00 AM",

    rentalDurationDays: 3,

    protectionPlan: false,

    rentalPlan: "daily",
  })

  // Filters for vehicle listing

  const [filterState, setFilterState] = useState<FilterState>({
    types: [],

    maxPrice: 500,

    transmissions: [],

    fuelTypes: [],

    seats: [],

    features: [],

    sortBy: "recommended",
  })

  // Confirmed booking modal state

  const [confirmedBooking, setConfirmedBooking] = useState<{
    bookingId: string

    car: Car

    customer: CustomerInfo

    totalAmount: number
  } | null>(null)

  useEffect(() => {
    ;(window as any).__setConfirmedBooking = setConfirmedBooking

    return () => {
      delete (window as any).__setConfirmedBooking
    }
  }, [])

  // Sync with Backend (Supabase PostgreSQL / SQLite fallback) on initial mount

  useEffect(() => {
    async function initData() {
      try {
        const isAuth = await api.verifyAdminSession().catch(() => false)

        if (isAuth) {
          setIsAdminAuthenticated(true)
        } else {
          // Token is missing, expired, or rejected: purge stale credentials

          localStorage.removeItem("motorly_admin_token")

          localStorage.removeItem("motorly_admin_user")

          setIsAdminAuthenticated(false)
        }

        // Load customer session if present

        const customerProfile = await api.getCustomerProfile().catch(() => null)

        if (customerProfile) {
          setCurrentUser(customerProfile)
        }

        const hasAdmin = api.hasAdminToken()

        const [remoteCars, remoteBookings] = await Promise.all([
          api
            .getCars({
              pickupDate: bookingState.pickupDate,
              returnDate: bookingState.returnDate,
            })
            .catch(() => null),

          hasAdmin
            ? api.getBookings().catch(() => null)
            : Promise.resolve(null),
        ])

        if (Array.isArray(remoteCars) && remoteCars.length > 0) {
          setCars(remoteCars)
          setIsBackendConnected(true)

          setSelectedCarId((prevSelected) => {
            try {
              if (typeof window !== "undefined") {
                const p = new URLSearchParams(window.location.search)
                const cParam = p.get("car") || p.get("carId")
                if (cParam && remoteCars.some((c) => c.id === cParam)) {
                  setBookingState((prev) => ({ ...prev, carId: cParam }))
                  return cParam
                }
              }
            } catch {}

            if (prevSelected && remoteCars.some((c) => c.id === prevSelected)) {
              setBookingState((prev) => ({ ...prev, carId: prevSelected }))
              return prevSelected
            }

            const firstId = remoteCars[0].id
            setBookingState((prev) => ({ ...prev, carId: firstId }))
            return firstId
          })
        }

        if (Array.isArray(remoteBookings)) {
          setBookings(remoteBookings)
        }
      } catch (err) {
        console.warn("Backend dynamic load:", err)
      }
    }

    initData()
  }, [])

  // Live Double-Booking Guard: Re-evaluate fleet availability whenever selected dates change
  useEffect(() => {
    if (!bookingState.pickupDate || !bookingState.returnDate) return
    let isCancelled = false

    api
      .getCars({
        pickupDate: bookingState.pickupDate,
        returnDate: bookingState.returnDate,
      })
      .then((freshCars) => {
        if (!isCancelled && Array.isArray(freshCars) && freshCars.length > 0) {
          setCars(freshCars)
        }
      })
      .catch(() => {})

    return () => {
      isCancelled = true
    }
  }, [bookingState.pickupDate, bookingState.returnDate])

  // Handle 401 Unauthorized globally for admin and customer sessions

  useEffect(() => {
    const handleAdminUnauthorized = () => {
      setIsAdminAuthenticated(false)

      localStorage.removeItem("motorly_admin_token")

      localStorage.removeItem("motorly_admin_user")
    }

    const handleCustomerUnauthorized = () => {
      setCurrentUser(null)

      localStorage.removeItem("motorly_customer_token")

      localStorage.removeItem("motorly_customer_user")
    }

    window.addEventListener(
      "motorly_admin_unauthorized",

      handleAdminUnauthorized,
    )

    window.addEventListener(
      "motorly_customer_unauthorized",

      handleCustomerUnauthorized,
    )

    return () => {
      window.removeEventListener(
        "motorly_admin_unauthorized",

        handleAdminUnauthorized,
      )

      window.removeEventListener(
        "motorly_customer_unauthorized",

        handleCustomerUnauthorized,
      )
    }
  }, [currentView])

  // Scroll to top on screen change

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [currentView, selectedCarId])

  const activeCar = useMemo(() => {
    if (!cars || cars.length === 0) return CARS[0]
    const matched = cars.find((c) => c.id === selectedCarId)
    return matched || cars[0] || CARS[0]
  }, [cars, selectedCarId])

  const handleToggleFavorite = (id: string) => {
    setFavorites((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleSelectCar = (carId: string) => {
    if (!carId) return
    try {
      localStorage.setItem("motorly_selected_car_id", carId)
    } catch {}

    setSelectedCarId(carId)
    setBookingState((prev) => ({ ...prev, carId }))

    if (typeof window !== "undefined") {
      window.history.pushState(
        null,
        "",
        `/?view=detail&car=${encodeURIComponent(carId)}`,
      )
    }

    setCurrentView("detail")
  }

  const handleSelectCategory = (category: VehicleType | "All") => {
    if (category === "All") {
      setFilterState((prev) => ({
        ...prev,

        types: [],
      }))
    } else {
      setFilterState((prev) => ({
        ...prev,

        types: [category],
      }))
    }

    setCurrentView("listing")
  }

  const handleSelectDuration = (
    tier: "Hourly" | "Daily" | "Weekly" | "Monthly",
  ) => {
    if (tier === "Hourly") {
      setBookingState((prev) => ({
        ...prev,

        rentalPlan: "hourly",

        rentalDurationDays: 1,

        returnDate: prev.pickupDate,
      }))
    } else {
      const days = tier === "Daily" ? 3 : tier === "Weekly" ? 7 : 30

      const parsed = Date.parse(bookingState.pickupDate)

      let newReturnDate = bookingState.returnDate

      if (!isNaN(parsed)) {
        const next = new Date(parsed + days * 24 * 60 * 60 * 1000)

        const monthNames = [
          "Jan",
          "Feb",
          "Mar",
          "Apr",
          "May",
          "Jun",
          "Jul",
          "Aug",
          "Sep",
          "Oct",
          "Nov",
          "Dec",
        ]

        newReturnDate = `${monthNames[next.getMonth()]} ${next.getDate()}, ${next.getFullYear()}`
      }

      setBookingState((prev) => ({
        ...prev,

        rentalPlan: tier.toLowerCase() as BookingState["rentalPlan"],

        rentalDurationDays: days,

        returnDate: newReturnDate,
      }))
    }
  }

  // Enforce customer login for booking reservations

  const handleProceedToCheckout = (carId?: string) => {
    const targetId = carId || selectedCarId || activeCar?.id

    if (targetId) {
      try {
        localStorage.setItem("motorly_selected_car_id", targetId)
      } catch {}
      setSelectedCarId(targetId)
      setBookingState((prev) => ({ ...prev, carId: targetId }))

      if (typeof window !== "undefined") {
        window.history.pushState(
          null,
          "",
          `/?view=checkout&car=${encodeURIComponent(targetId)}`,
        )
      }
    }

    if (!currentUser) {
      setAuthReturnView("checkout")

      setCurrentView("auth")
    } else {
      setCurrentView("checkout")
    }
  }

  // Guard navigation to Admin view with dedicated URL routing

  const handleNavigate = (view: ViewMode) => {
    if (view === "admin") {
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href)
        url.searchParams.set("view", "admin")
        window.history.pushState(null, "", url.toString())
      }
      setCurrentView("admin")
    } else if (view === "auth") {
      setAuthReturnView(currentView !== "auth" ? currentView : "home")
      setCurrentView("auth")
    } else {
      if (typeof window !== "undefined") {
        if (view === "home") {
          const url = new URL(window.location.href)
          url.searchParams.delete("view")
          window.history.pushState(null, "", "/" + (url.search ? url.search : ""))
        } else if (view === "detail" && selectedCarId) {
          window.history.pushState(
            null,
            "",
            `/?view=detail&car=${encodeURIComponent(selectedCarId)}`,
          )
        } else if (view === "checkout" && selectedCarId) {
          window.history.pushState(
            null,
            "",
            `/?view=checkout&car=${encodeURIComponent(selectedCarId)}`,
          )
        } else {
          window.history.pushState(null, "", `/?view=${view}`)
        }
      }

      setCurrentView(view)
    }

    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const handleConfirmBooking = async (details: {
    customer: CustomerInfo
    driver: DriverInfo
    payment: PaymentInfo
    totalAmount: number
    bookingId: string
    promoCode?: string
    discountPercent?: number
    discountAmount?: number
    tripReason?: string
    notes?: string
    deliveryType?: "garage" | "custom"
    deliveryLocationCustom?: string
    deliveryFee?: number
    returnType?: "garage" | "custom"
    returnLocationCustom?: string
    returnFee?: number
    optionalServices?: string[]
    optionalServicesCost?: number
    securityDeposit?: number
    remarks?: string
    clientSignature?: string
    conditionPins?: ConditionPin[]
    conditionPhotos?: string[]
    deliveryCoordinates?: DeliveryCoordinates
    returnCoordinates?: DeliveryCoordinates
  }) => {
    if (details.tripReason) {
      setBookingState((prev) => ({ ...prev, tripReason: details.tripReason }))
    }
    if (!currentUser) {
      setAuthReturnView("checkout")
      setCurrentView("auth")
      return
    }

    if (!activeCar) {
      alert(
        "No vehicle selected. Please select a vehicle from our fleet catalog.",
      )
      setCurrentView("listing")
      return
    }

    const defaultGarageLoc =
      activeCar.garageAddress ||
      activeCar.garageName ||
      activeCar.location ||
      "36 Triq Il-Kbira, Mgarr, Malta"

    const pickupLocation =
      details.deliveryType === "custom" && details.deliveryLocationCustom
        ? details.deliveryLocationCustom
        : defaultGarageLoc

    const returnLocation =
      details.returnType === "custom" && details.returnLocationCustom
        ? details.returnLocationCustom
        : defaultGarageLoc

    const newRecordPayload = {
      id: details.bookingId,
      customer: details.customer,
      driver: details.driver,
      pickupLocation,
      returnLocation,
      pickupDate: bookingState.pickupTime
        ? `${bookingState.pickupDate} ${bookingState.pickupTime}`
        : bookingState.pickupDate,
      returnDate: bookingState.returnTime
        ? `${bookingState.returnDate} ${bookingState.returnTime}`
        : bookingState.returnDate,
      requestedCategory: activeCar.type,
      matchedCarId: activeCar.id,
      status: "Pending Assignment" as const,
      approvedByAdmin: false,
      totalAmount: details.totalAmount,
      promoCode: details.promoCode,
      createdAt: new Date().toISOString(),
      userId: currentUser?.id,
      tripReason: details.tripReason || "Travel & Leisure",
      notes: details.notes || (details.tripReason ? `Trip Purpose: ${details.tripReason}` : "Travel & Leisure"),
      deliveryType: details.deliveryType || "garage",
      deliveryLocationCustom: details.deliveryLocationCustom,
      deliveryFee: details.deliveryFee || 0,
      returnType: details.returnType || "garage",
      returnLocationCustom: details.returnLocationCustom,
      returnFee: details.returnFee || 0,
      optionalServices: details.optionalServices || [],
      optionalServicesCost: details.optionalServicesCost || 0,
      securityDeposit: details.securityDeposit || 700,
      remarks: details.remarks || "",
      clientSignature: details.clientSignature || "",
      conditionPins: details.conditionPins || [],
      conditionPhotos: details.conditionPhotos || [],
      deliveryCoordinates: details.deliveryCoordinates,
      returnCoordinates: details.returnCoordinates,
    }

    // Dynamic backend sync into Supabase PostgreSQL

    try {
      const created = await api.createBooking(newRecordPayload)

      // Successfully saved in Supabase PostgreSQL!

      setBookings((prev) => [
        created,

        ...prev.filter((b) => b.id !== created.id),
      ])

      const freshCars = await api
        .getCars({
          pickupDate: bookingState.pickupDate,
          returnDate: bookingState.returnDate,
        })
        .catch(() => null)

      if (freshCars) setCars(freshCars)

      // Show confirmation modal to customer only after verified persistence

      setConfirmedBooking({
        bookingId: created.id,

        car: activeCar,

        customer: details.customer,

        totalAmount: details.totalAmount,
      })
    } catch (e: any) {
      console.error("Booking backend persistence error:", e)

      alert(
        `Reservation Failed: ${
          e.message ||
          "Could not reserve vehicle. Please select alternative dates or car."
        }`,
      )
    }
  }

  return (
    <div className="w-full max-w-full overflow-x-hidden min-h-screen flex flex-col bg-[#FAF7F2] text-[#17191C]">
      {/* 0. Cinematic Car Intro Animation (Like Keka starting animation) */}
      {showEntrance && (
        <CarEntranceAnimation
          onComplete={() => {
            try {
              sessionStorage.setItem("motorly_intro_completed", "true")
            } catch {}
            setShowEntrance(false)
          }}
          onSkip={() => {
            try {
              sessionStorage.setItem("motorly_intro_completed", "true")
            } catch {}
            setShowEntrance(false)
          }}
        />
      )}

      {/* Header (hidden in dedicated full-screen admin & auth mode for cleaner layout) */}
      {currentView !== "admin" && currentView !== "auth" && (
        <Header
          currentView={currentView}
          onNavigate={handleNavigate}
          currentUser={currentUser}
          setCurrentUser={setCurrentUser}
          compareCount={compareIds.length}
          isAdminAuthenticated={isAdminAuthenticated}
          onLogoutCustomer={() => {
            api.logoutCustomer()

            setCurrentUser(null)
          }}
        />
      )}

      {/* Main Flow Views */}
      <main className="flex-1">
        {currentView === "home" && (
          <HomeView
            cars={cars}
            bookingState={bookingState}
            setBookingState={setBookingState}
            onSearch={() => setCurrentView("listing")}
            onSelectCategory={handleSelectCategory}
            onSelectCar={handleSelectCar}
            onQuickBook={handleProceedToCheckout}
            onNavigateCompare={() => setCurrentView("compare")}
          />
        )}

        {currentView === "listing" && (
          <ListingView
            cars={cars}
            bookingState={bookingState}
            setBookingState={setBookingState}
            filterState={filterState}
            setFilterState={setFilterState}
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
            compareIds={compareIds}
            setCompareIds={setCompareIds}
            onNavigateCompare={() => setCurrentView("compare")}
            onSelectCar={handleSelectCar}
            onQuickBook={handleProceedToCheckout}
          />
        )}

        {currentView === "compare" && (
          <CompareView
            cars={cars}
            compareIds={compareIds}
            setCompareIds={setCompareIds}
            onSelectCar={handleSelectCar}
            onQuickBook={handleProceedToCheckout}
            onNavigateHome={() => setCurrentView("home")}
            onNavigateListing={() => setCurrentView("listing")}
          />
        )}

        {currentView === "detail" && (
          <CarDetailView
            car={activeCar}
            allCars={cars}
            bookingState={bookingState}
            setBookingState={setBookingState}
            onProceedToBooking={() => handleProceedToCheckout(activeCar?.id)}
            onSelectSimilarCar={handleSelectCar}
            onNavigateHome={() => handleNavigate("home")}
            onNavigateListing={() => handleNavigate("listing")}
          />
        )}

        {currentView === "checkout" && (
          <CheckoutView
            car={activeCar}
            bookingState={bookingState}
            setBookingState={setBookingState}
            currentUser={currentUser}
            onNavigateAuth={(returnView) => {
              setAuthInitialTab("customer")

              setAuthReturnView(returnView || "checkout")

              setCurrentView("auth")
            }}
            onConfirmBooking={handleConfirmBooking}
            onNavigateHome={() => setCurrentView("home")}
            onNavigateListing={() => setCurrentView("listing")}
          />
        )}

        {currentView === "my-bookings" && (
          <MyBookingsView
            cars={cars}
            currentUser={currentUser}
            setCurrentUser={setCurrentUser}
            allBookings={bookings}
            onBookingsChange={setBookings}
            onNavigateHome={() => setCurrentView("home")}
            onNavigateListing={() => setCurrentView("listing")}
          />
        )}

        {/* Dedicated 1-Person Boutique Garage About Page */}
        {currentView === "about" && <AboutView onNavigate={handleNavigate} />}

        {/* Dedicated Direct Garage Owner Contact & Inquiry Page */}
        {currentView === "contact" && (
          <ContactView onNavigate={handleNavigate} />
        )}

        {/* Dedicated Modern JWT Customer Authentication Page */}
        {currentView === "auth" && (
          <AuthView
            initialMode="signin"
            initialResetToken={resetTokenParam}
            initialResetEmail={resetEmailParam}
            onClearResetToken={handleClearResetToken}
            onSuccess={(_role, user) => {
              if (user) setCurrentUser(user)

              setCurrentView(
                authReturnView === "admin"
                  ? "my-bookings"
                  : authReturnView || "my-bookings",
              )
            }}
            onNavigateHome={() => setCurrentView("home")}
            onNavigateListing={() => setCurrentView("listing")}
          />
        )}

        {/* Dynamic Admin Panel View (Only accessible when verified authenticated) */}
        {currentView === "admin" && isAdminAuthenticated && (
          <>
            <AdminView
              cars={cars}
              setCars={setCars}
              bookings={bookings}
              setBookings={setBookings}
              targetBookingId={targetBookingId || undefined}
              onClearTargetBookingId={handleClearTargetBooking}
              onExitAdmin={() => {
                handleClearTargetBooking()
                if (typeof window !== "undefined") {
                  window.history.pushState(null, "", "/")
                }

                setCurrentView("home")
              }}
              onLogoutAdmin={() => {
                api.logoutAdmin()
                handleClearTargetBooking()

                setIsAdminAuthenticated(false)

                localStorage.setItem("motorly_current_view", "home")

                if (typeof window !== "undefined") {
                  window.history.pushState(null, "", "/")
                }

                setCurrentView("home")
              }}
            />
            {resetTokenParam && (
              <ForgotPasswordModal
                isOpen={true}
                role="admin"
                initialEmail={resetEmailParam || "pitstopcarhire@gmail.com"}
                initialResetToken={resetTokenParam}
                onClose={handleClearResetToken}
                onResetSuccess={handleClearResetToken}
              />
            )}
          </>
        )}

        {/* Isolated Secure Executive Staff Gate */}
        {currentView === "admin" && !isAdminAuthenticated && (
          <AdminLoginGate
            initialResetToken={resetTokenParam}
            initialResetEmail={resetEmailParam}
            onClearResetToken={handleClearResetToken}
            onSuccess={() => {
              setIsAdminAuthenticated(true)

              api
                .getBookings()
                .then((b) => b && setBookings(b))
                .catch(() => {})
            }}
            onNavigateHome={() => setCurrentView("home")}
          />
        )}
      </main>

      {/* Footer (only on customer storefront views) */}
      {currentView !== "admin" && currentView !== "auth" && (
        <Footer onNavigate={handleNavigate} />
      )}

      {/* WhatsApp Direct Concierge FAB (Only visible on customer storefront views) */}
      {currentView !== "admin" && <WhatsAppSupportFAB activeCar={activeCar} />}

      {/* Booking Confirmation Modal */}
      {confirmedBooking && (
        <ConfirmationModal
          bookingId={confirmedBooking.bookingId}
          car={confirmedBooking.car}
          bookingState={bookingState}
          customer={confirmedBooking.customer}
          totalAmount={confirmedBooking.totalAmount}
          onClose={() => setConfirmedBooking(null)}
          onNavigateHome={() => {
            setConfirmedBooking(null)

            setCurrentView("home")
          }}
          onNavigateListing={() => {
            setConfirmedBooking(null)

            setCurrentView("listing")
          }}
          onNavigateMyBookings={() => {
            setConfirmedBooking(null)

            setCurrentView("my-bookings")
          }}
        />
      )}

      {/* Admin Authentication Modal */}
      <AdminLoginModal
        isOpen={isAdminModalOpen}
        onClose={() => {
          setIsAdminModalOpen(false)

          if (currentView === "admin") {
            setCurrentView("home")
          }
        }}
        onSuccess={() => {
          setIsAdminAuthenticated(true)

          setIsAdminModalOpen(false)

          setCurrentView("admin")

          api
            .getBookings()
            .then((b) => b && setBookings(b))
            .catch(() => {})
        }}
      />
    </div>
  )
}
