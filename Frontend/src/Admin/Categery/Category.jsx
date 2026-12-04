import React, { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import api from "../../api";
import {
    FiPlus,
    FiEdit2,
    FiTrash2,
    FiX,
    FiImage,
    FiUploadCloud,
    FiSearch,
    FiGrid,
    FiList,
    FiChevronLeft,
    FiChevronRight,
    FiCheckCircle,
    FiAlertCircle,
    FiBox,
    FiLayers,
    FiFilter,
    FiDownload,
} from "react-icons/fi";
import imageCompression from "browser-image-compression";
import { toast, Toaster } from "react-hot-toast";
import { useAuth } from "../../PrivateRouter/AuthContext";
import useAdminCachedList, { invalidateAdminListCache } from "../useAdminCachedList";
import StatCardGrid from "../Components/StatCardGrid";
import DateRangeFilter from "../Components/DateRangeFilter";
import { resolveDatePreset } from "../Components/dateRange";
import { resolveBackendImageUrl } from "../../Components/Home/productDisplay";

const getCategoryImageUrl = (images) => {
    let image = images;
    if (typeof image === "string") {
        try {
            const parsed = JSON.parse(image);
            image = Array.isArray(parsed) ? parsed[0] : image;
        } catch {
            // Category image paths may be stored as plain strings.
        }
    }
    if (Array.isArray(image)) image = image[0];
    return typeof image === "string" ? resolveBackendImageUrl(image) : "";
};

const Category = () => {
    const { user } = useAuth();
    const [dateRange, setDateRange] = useState(() => resolveDatePreset("all"));
    const categoryCacheKey = dateRange.startDate
        ? `admin:categories:${dateRange.startDate}:${dateRange.endDate}`
        : "admin:categories";
    // ---- Global State ----
    const {
        data: categories,
        setData: setCategories,
        refresh: refreshCategories,
        loading,
        refreshing
    } = useAdminCachedList(categoryCacheKey, async () => {
        const response = await api.get("/categories", {
            params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
        });
        return response.data;
    }, []);

    // ---- View & Pagination State ----
    const [viewMode, setViewMode] = useState("table"); 
    const [searchQuery, setSearchQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState("All");
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);

    // ---- Modal State ----
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [formData, setFormData] = useState({
        catId: "",
        name: "",
        description: "",
        subcategory: "",
        images: []
    });

    const [subcategories, setSubcategories] = useState([]);
    const [subInput, setSubInput] = useState("");

    // ---- Derived Data (Search & Pagination) ----
    const filteredCategories = useMemo(() => {
        return categories.filter(cat => {
            const matchesSearch = cat.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                                  cat.catId.toLowerCase().includes(searchQuery.toLowerCase());
            const catStatus = cat.status || 'Active';
            const matchesStatus = statusFilter === 'All' || catStatus === statusFilter;
            return matchesSearch && matchesStatus;
        });
    }, [categories, searchQuery, statusFilter]);

    const totalPages = Math.ceil(filteredCategories.length / itemsPerPage) || 1;
    const currentCategories = filteredCategories.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage
    );

    // Stats calculations
    const activeCount = categories.filter(c => (c.status || 'Active') === 'Active').length;
    const inactiveCount = categories.filter(c => c.status === 'Inactive').length;

    // ---- Event Handlers ----
    const handleSearch = (e) => {
        setSearchQuery(e.target.value);
        setCurrentPage(1);
    };

    const handleAddSubcategory = (e) => {
        if (e.key === 'Enter' && subInput.trim()) {
            e.preventDefault();
            if (!subcategories.includes(subInput.trim())) {
                setSubcategories([...subcategories, subInput.trim()]);
            }
            setSubInput("");
        }
    };

    const removeSubcategory = (subToRemove) => {
        setSubcategories(subcategories.filter(sub => sub !== subToRemove));
    };

    const handleInputChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleImageUpload = async (e) => {
        try {
            const input = e.currentTarget;
            const files = Array.from(input.files || []);
            input.value = "";
            const remainingSlots = 20 - formData.images.length;
            if (files.length > remainingSlots) {
                toast.error(`You can upload up to 20 images per category.`);
                return;
            }
            const unsupportedFile = files.find(file => !["image/png", "image/jpeg"].includes(file.type));
            if (unsupportedFile) {
                toast.error("Choose PNG or JPG images only.");
                return;
            }
            const oversizedFile = files.find(file => file.size > 5 * 1024 * 1024);
            if (oversizedFile) {
                toast.error("Each image must be 5 MB or smaller.");
                return;
            }
            const imagesArray = await Promise.all(
                files.map(async (file) => {
                    const compressed = await imageCompression(file, {
                        maxSizeMB: 0.2,
                        maxWidthOrHeight: 600,
                    });
                    return imageCompression.getDataUrlFromFile(compressed);
                })
            );

            setFormData((p) => ({
                ...p,
                images: [...(Array.isArray(p.images) ? p.images : []), ...imagesArray],
            }));
            toast.success("Images added!");
        } catch (error) {
            console.error("Image upload failed:", error);
            toast.error("Image upload failed");
        }
    };

    const removeImage = (indexToRemove) => {
        setFormData(p => ({
            ...p,
            images: p.images.filter((_, idx) => idx !== indexToRemove)
        }));
    };

    const handleSaveCategory = async () => {
        if (!formData.catId || !formData.name) return;

        try {
            const imagesToKeep = formData.images.filter(image => !image.startsWith("data:image/"));
            const imageUploads = formData.images.filter(image => image.startsWith("data:image/"));
            const categoryData = new FormData();
            categoryData.append("catId", formData.catId);
            categoryData.append("name", formData.name);
            categoryData.append("description", formData.description || "");
            categoryData.append("subcategory", JSON.stringify(subcategories));
            categoryData.append("images", JSON.stringify(imagesToKeep));
            categoryData.append("user_id", user?.user_id || formData.user_id || "null");

            for (const imageData of imageUploads) {
                let imageBlob = await (await fetch(imageData)).blob();
                if (!["image/png", "image/jpeg"].includes(imageBlob.type)) {
                    imageBlob = await imageCompression(imageBlob, {
                        maxSizeMB: 0.2,
                        maxWidthOrHeight: 600,
                        fileType: "image/jpeg",
                    });
                }
                const extension = imageBlob.type === "image/png" ? "png" : "jpg";
                categoryData.append("images", imageBlob, `category.${extension}`);
            }

            if (isEditing) {
                const response = await api.put(`/categories/${formData.catId}`, categoryData);
                invalidateAdminListCache("admin:categories");
                setCategories(categories.map(cat => cat.catId === formData.catId ? response.data : cat));
            } else {
                const response = await api.post("/categories", categoryData);
                invalidateAdminListCache("admin:categories");
                if (dateRange.startDate) {
                    try {
                        await refreshCategories();
                    } catch (refreshError) {
                        console.error("Category was created, but the filtered list could not be refreshed:", refreshError);
                        toast.error("Category was created, but the filtered list could not be refreshed.");
                    }
                } else {
                    setCategories([response.data, ...categories]);
                }
                toast.success("Category created successfully!");
            }
            setIsModalOpen(false);
            resetModalForm();
        } catch (error) {
            console.error("Failed to save category:", error);
            toast.error(error.response?.data?.message || "Failed to save category.");
        }
    };

    const handleDeleteCategory = async (catIdToDelete) => {
        if (window.confirm("Are you sure you want to delete this category?")) {
            try {
                await api.delete(`/categories/${catIdToDelete}`);
                invalidateAdminListCache("admin:categories");
                setCategories(categories.filter(cat => cat.catId !== catIdToDelete));

                if (currentCategories.length === 1 && currentPage > 1) {
                    setCurrentPage(currentPage - 1);
                }
            } catch (error) {
                console.error("Failed to delete category:", error);
                alert("Failed to delete category.");
            }
        }
    };

    const resetModalForm = () => {
        setFormData({ catId: "", name: "", description: "", subcategory: "", images: [] });
        setSubcategories([]);
        setIsEditing(false);
    };

    const openAddModal = async () => {
        let allCategories = categories;
        if (dateRange.startDate) {
            try {
                const response = await api.get("/categories");
                if (!Array.isArray(response.data)) throw new TypeError("The server returned an invalid categories list.");
                allCategories = response.data;
            } catch (error) {
                console.error("Could not load categories to determine the next category ID:", error);
                toast.error(error.response?.data?.message || "Could not load categories to determine the next category ID.");
                return;
            }
        }
        let nextId = "CAT001";
        if (allCategories.length > 0) {
            const existingIds = allCategories.map(c => {
                const match = c.catId.match(/\d+/);
                return match ? parseInt(match[0], 10) : 0;
            });
            const maxId = Math.max(...existingIds);
            nextId = `CAT${String(maxId + 1).padStart(3, '0')}`;
        }
        resetModalForm();
        setFormData(prev => ({ ...prev, catId: nextId }));
        setIsModalOpen(true);
    };

    const openEditModal = (category) => {
        setFormData({
            catId: category.catId,
            name: category.name,
            description: category.description,
            subcategory: "",
            images: Array.isArray(category.images) ? category.images : (category.images ? [category.images] : [])
        });
        setSubcategories(category.subcategory || []);
        setIsEditing(true);
        setIsModalOpen(true);
    };

    // Helper for dummy date formatting if missing
    const formatDate = (dateString) => {
        if (!dateString) {
            return {
                date: "20 May 2024",
                time: "10:30 AM"
            };
        }
        const d = new Date(dateString);
        return {
            date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
            time: d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
        };
    };

    // ---- Renderers ----
    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700 min-h-screen pb-20 font-sans">
            <Toaster position="top-right" />

           

            {/* Stats Cards Row */}
            <div className="mb-6">
                <StatCardGrid
                    gridClassName="grid grid-cols-1 gap-x-2 gap-y-[20px] md:grid-cols-3"
                    cards={[
                        {
                            id: "total_categories",
                            label: "Total Categories",
                            value: Number(categories.length).toLocaleString("en-IN"),
                            trend: "All category collections",
                            sub: "Catalog groups",
                            icon: <FiBox />,
                            iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
                            cardStyle: { backgroundColor: "#123B32", borderColor: "#2C6A55" },
                            trendColor: "#86EFAC",
                            pulse: true,
                            chartColor: "#6EE7B7",
                            onAction: () => {
                                setStatusFilter("All");
                                setCurrentPage(1);
                            },
                        },
                        {
                            id: "active_categories",
                            label: "Active",
                            value: Number(activeCount).toLocaleString("en-IN"),
                            trend: "Active collections",
                            sub: "Visible in store",
                            icon: <FiCheckCircle />,
                            iconStyle: { background: "linear-gradient(145deg, #F7C84B, #B87500)", color: "#FFFFFF" },
                            cardStyle: { backgroundColor: "#3D3019", borderColor: "#8B6D2E" },
                            trendColor: "#86EFAC",
                            pulse: true,
                            chartColor: "#FCD36B",
                            onAction: () => {
                                setStatusFilter((prev) => (prev === "Active" ? "All" : "Active"));
                                setCurrentPage(1);
                            },
                        },
                        {
                            id: "inactive_categories",
                            label: "Inactive",
                            value: Number(inactiveCount).toLocaleString("en-IN"),
                            trend: "Inactive collections",
                            sub: "Hidden from store",
                            icon: <FiAlertCircle />,
                            iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
                            cardStyle: { backgroundColor: "#14324A", borderColor: "#35719A" },
                            trendColor: "#FCD34D",
                            pulse: false,
                            chartColor: "#7DD3FC",
                            onAction: () => {
                                setStatusFilter((prev) => (prev === "Inactive" ? "All" : "Inactive"));
                                setCurrentPage(1);
                            },
                        },
                    ]}
                />
            </div>

            {/* Filter Bar */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex flex-col items-stretch gap-3 mb-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
                <div className="relative w-full sm:max-w-md sm:flex-1">
                    <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 text-lg" />
                    <input
                        type="text"
                        placeholder="Search categories by name, ID..."
                        value={searchQuery}
                        onChange={handleSearch}
                        className="w-full pl-11 pr-4 py-2.5 bg-gray-50 border border-gray-100 rounded-xl text-sm text-gray-700 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all font-medium placeholder:text-gray-400"
                    />
                </div>
                
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-3">
                    <DateRangeFilter
                        initialValue={dateRange}
                        onApply={(range) => {
                            setDateRange(range);
                            setCurrentPage(1);
                        }}
                        compact
                        className="w-full sm:w-auto"
                    />
                    <div className="relative min-w-0 flex-1 sm:flex-none">
                        <select
                            value={statusFilter}
                            onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
                            className="w-full appearance-none bg-white border border-gray-200 text-sm font-bold text-gray-600 pl-4 pr-10 py-2.5 rounded-xl outline-none focus:border-amber-400 cursor-pointer sm:w-auto"
                        >
                            <option value="All">Select Status</option>
                            <option value="Active">Active</option>
                            <option value="Inactive">Inactive</option>
                        </select>
                    </div>
                   
                    <div className="flex shrink-0 bg-white p-1 rounded-xl border border-gray-200 shadow-sm">
                        <button onClick={() => setViewMode("table")} className={`p-2 rounded-lg transition-all ${viewMode === 'table' ? 'bg-[#003B3B] text-white' : 'text-gray-400 hover:text-slate-600'}`}>
                            <FiList size={18} />
                        </button>
                        <button onClick={() => setViewMode("grid")} className={`p-2 rounded-lg transition-all ${viewMode === 'grid' ? 'bg-[#003B3B] text-white' : 'text-gray-400 hover:text-slate-600'}`}>
                            <FiGrid size={18} />
                        </button>
                    </div>
                    <button onClick={openAddModal} className="flex w-full items-center justify-center gap-2 whitespace-nowrap py-3 bg-[#003B3B] hover:bg-[#008577] text-white px-5 rounded-md text-sm font-bold transition-all shadow-md active:scale-95 sm:w-auto">
                        <FiPlus size={18} /> Add New Category
                    </button>
                </div>
            </div>

            {/* Content Area */}
            {loading ? (
                <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-12 flex flex-col items-center justify-center">
                    <div className="w-10 h-10 border-4 border-amber-100 border-t-amber-500 rounded-full animate-spin mb-4"></div>
                    <p className="text-gray-500 font-bold">Loading Categories...</p>
                </div>
            ) : currentCategories.length === 0 ? (
                <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-16 flex flex-col items-center justify-center">
                    <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center text-gray-300 mb-4">
                        <FiSearch size={32} />
                    </div>
                    <h3 className="text-lg font-bold text-slate-800">No categories found</h3>
                    <p className="text-gray-400 text-sm mt-1">Adjust your search or filter to find what you're looking for.</p>
                </div>
            ) : viewMode === 'table' ? (
                <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden mb-6">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left whitespace-nowrap">
                            <thead>
                                <tr className="bg-[#003B3B] border-b border-[#008577]">
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">S.NO.</th>
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">CATEGORY</th>
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">DESCRIPTION</th>
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">PRODUCTS</th>
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">STATUS</th>
                                    <th className="text-[10px] font-bold text-white uppercase tracking-wider w-10 px-4 py-4">ACTIONS</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {currentCategories.map((cat, ind) => {
                                    const sNo = (currentPage - 1) * itemsPerPage + ind + 1;
                                    const status = cat.status || (ind % 4 === 3 ? 'Inactive' : 'Active');
                                    const totalProds = cat.totalProducts || Math.floor(Math.random() * 20 + 2);

                                    return (
                                        <tr key={cat.catId} className="hover:bg-gray-50/50 transition-colors group">
                                            <td className="text-sm font-bold text-gray-500 px-4 py-4">{sNo}</td>
                                            <td className="px-4 py-4">
                                                <div className="flex items-center gap-4">
                                                    <div className="w-12 h-12 rounded-xl overflow-hidden bg-gray-100 shrink-0 border border-gray-200">
                                                        {cat.images && cat.images.length > 0 ? (
                                                            <img src={getCategoryImageUrl(cat.images)} alt={cat.name} onError={(event) => { event.currentTarget.style.display = "none"; }} className="w-full h-full object-cover" />
                                                        ) : (
                                                            <div className="w-full h-full flex items-center justify-center"><FiImage className="text-gray-400" /></div>
                                                        )}
                                                    </div>
                                                    <div>
                                                        <h4 className="text-sm font-bold text-slate-800 mb-0.5">{cat.name}</h4>
                                                        <p className="text-[11px] text-gray-400 font-medium">ID: {cat.catId || "N/A"}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="text-sm font-medium text-gray-500 max-w-[200px] truncate px-4 py-4">
                                                {cat.description || "No description"}
                                            </td>
                                            <td className="text-sm font-bold text-slate-800 text-center px-4 py-4">
                                                {totalProds}
                                            </td>
                                            <td className="text-center px-4 py-4">
                                                {status === 'Active' ? (
                                                    <span className="inline-block px-3 py-1 bg-amber-50 text-amber-800 text-[11px] font-bold rounded-lg">
                                                        Active
                                                    </span>
                                                ) : (
                                                    <span className="inline-block px-3 py-1 bg-stone-100 text-stone-600 text-[11px] font-bold rounded-lg">
                                                        Inactive
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-4">
                                                <div className="flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    <button disabled={refreshing} onClick={() => openEditModal(cat)} className="w-8 h-8 flex items-center justify-center rounded-full bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors disabled:cursor-not-allowed disabled:opacity-50" title="Edit">
                                                        <FiEdit2 size={14} />
                                                    </button>
                                                    <button disabled={refreshing} onClick={() => handleDeleteCategory(cat.catId)} className="w-8 h-8 flex items-center justify-center rounded-full bg-red-50 text-red-500 hover:bg-red-100 transition-colors disabled:cursor-not-allowed disabled:opacity-50" title="Delete">
                                                        <FiTrash2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 mb-6">
                    {currentCategories.map((cat, ind) => {
                        const status = cat.status || (ind % 4 === 3 ? 'Inactive' : 'Active');
                        const totalProds = cat.totalProducts || Math.floor(Math.random() * 20 + 2);

                        return (
                            <div key={cat.catId} className="bg-white rounded-2xl p-5 border border-gray-200 shadow-sm hover:shadow-md transition-all flex flex-col h-full">
                                <div className="flex items-start justify-between mb-4">
                                    <div className="w-14 h-14 rounded-xl overflow-hidden border border-gray-100 bg-gray-50 flex items-center justify-center shrink-0">
                                        {cat.images && cat.images.length > 0 ? (
                                            <img src={getCategoryImageUrl(cat.images)} alt={cat.name} onError={(event) => { event.currentTarget.style.display = "none"; }} className="w-full h-full object-cover" />
                                        ) : (
                                            <FiImage className="text-gray-400 text-xl" />
                                        )}
                                    </div>
                                    <span className="bg-gray-100 text-gray-500 text-[10px] font-bold tracking-wider uppercase px-2 py-1 rounded">
                                        {cat.catId || "N/A"}
                                    </span>
                                </div>

                                <div className="flex-1">
                                    <h3 className="text-sm font-bold text-slate-800 mb-1">{cat.name}</h3>
                                    <p className="text-xs text-gray-500 mb-4 line-clamp-2">
                                        {cat.description || "No description provided."}
                                    </p>
                                    
                                    <div className="flex items-center gap-4 mb-4">
                                        <div>
                                            <p className="text-[10px] text-gray-400 font-medium">Products</p>
                                            <p className="text-sm font-bold text-gray-800">{totalProds}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] text-gray-400 font-medium">Status</p>
                                            {status === 'Active' ? (
                                                <span className="inline-block px-2 py-0.5 mt-0.5 bg-amber-50 text-amber-800 text-[10px] font-bold uppercase rounded">Active</span>
                                            ) : (
                                                <span className="inline-block px-2 py-0.5 mt-0.5 bg-stone-100 text-stone-600 text-[10px] font-bold uppercase rounded">Inactive</span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-auto pt-4 border-t border-gray-50 flex items-center gap-2 shrink-0">
                                    <button disabled={refreshing} onClick={() => openEditModal(cat)} className="flex-1 py-1.5 flex items-center justify-center gap-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50 transition-colors text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50">
                                        <FiEdit2 size={12} /> Edit
                                    </button>
                                    <button disabled={refreshing} onClick={() => handleDeleteCategory(cat.catId)} className="flex-1 py-1.5 flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 text-red-500 hover:bg-red-50 transition-colors text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50">
                                        <FiTrash2 size={12} /> Delete
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Pagination / Footer */}
            {!loading && totalPages > 0 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="text-sm font-bold text-gray-500">
                        Showing {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, filteredCategories.length)} of {filteredCategories.length} categories
                    </div>
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                            disabled={currentPage === 1}
                            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50 transition-colors shadow-sm"
                        >
                            <FiChevronLeft size={16} />
                        </button>
                        <button className="w-9 h-9 flex items-center justify-center rounded-xl bg-[#003B3B] text-white text-sm font-bold shadow-sm">
                            {currentPage}
                        </button>
                        <button
                            onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                            disabled={currentPage === totalPages}
                            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50 transition-colors shadow-sm"
                        >
                            <FiChevronRight size={16} />
                        </button>
                    </div>
                </div>
            )}

            {/* Add/Edit Category Modal */}
            {isModalOpen && createPortal(
                <div className="fixed inset-0 flex items-center justify-center bg-slate-900/60 backdrop-blur-md p-4" style={{ zIndex: 9999 }}>
                    <div className="bg-white rounded-[24px] shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
                        <div className="flex items-center justify-between p-6 border-b border-gray-100 shrink-0">
                            <div>
                                <h2 className="text-xl font-black text-slate-800">
                                    {isEditing ? 'Edit Category' : 'Add New Category'}
                                </h2>
                                {isEditing && <p className="text-xs text-gray-500 mt-1 font-medium">Editing ID: <span className="font-bold text-amber-700">{formData.catId}</span></p>}
                            </div>
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="p-2 text-gray-400 hover:text-slate-700 hover:bg-gray-100 rounded-full transition-colors"
                            >
                                <FiX size={20} />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto flex-1">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {/* Left Column: Inputs */}
                                <div className="space-y-4">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 mb-1.5">Category ID (Auto)</label>
                                        <input
                                            type="text"
                                            name="catId"
                                            value={formData.catId}
                                            readOnly
                                            className="w-full bg-gray-50 border border-gray-200 text-gray-500 font-bold rounded-xl px-4 py-2.5 cursor-not-allowed focus:outline-none text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 mb-1.5">Category Name</label>
                                        <input
                                            type="text"
                                            name="name"
                                            value={formData.name}
                                            onChange={handleInputChange}
                                            placeholder="e.g. Gold Necklace"
                                            className="w-full bg-white border border-gray-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all font-medium text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 mb-1.5">Description</label>
                                        <textarea
                                            name="description"
                                            value={formData.description}
                                            onChange={handleInputChange}
                                            placeholder="Enter gold jewellery category description..."
                                            rows="4"
                                            className="w-full bg-white border border-gray-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all resize-none font-medium text-sm"
                                        ></textarea>
                                    </div>
                                </div>

                                {/* Right Column: Advanced */}
                                <div className="space-y-4">
                                    {/* Multiple Subcategories Input */}
                                    <div>
                                        <label className="flex items-center justify-between text-xs font-bold text-gray-700 mb-1.5">
                                            <span>Subcategories</span>
                                            <span className="text-[10px] text-gray-400 font-medium">Press enter to add</span>
                                        </label>
                                        <div className="bg-white border border-gray-200 rounded-xl p-2 min-h-[100px] focus-within:ring-2 focus-within:ring-amber-500/20 focus-within:border-amber-500 transition-all">
                                            <div className="flex flex-wrap gap-2 mb-2">
                                                {subcategories.map((sub, idx) => (
                                                    <span key={idx} className="flex items-center gap-1.5 bg-amber-50 text-amber-800 px-2 py-1 rounded-lg text-xs font-bold">
                                                        {sub}
                                                        <button
                                                            onClick={() => removeSubcategory(sub)}
                                                            className="text-amber-700 hover:text-red-500 transition-colors"
                                                        >
                                                            <FiX size={12} />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                            <input
                                                type="text"
                                                value={subInput}
                                                onChange={(e) => setSubInput(e.target.value)}
                                                onKeyDown={handleAddSubcategory}
                                                placeholder="Type and press Enter..."
                                                className="w-full bg-transparent border-none outline-none text-slate-800 px-1 py-1 text-sm font-medium placeholder:text-gray-400"
                                            />
                                        </div>
                                    </div>

                                    {/* Image Dropzone */}
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 mb-1.5">Category Images</label>
                                        {formData.images && formData.images.length > 0 ? (
                                            <div className="grid grid-cols-3 gap-2 mb-2">
                                                {formData.images.map((imgUrl, idx) => (
                                                    <div key={idx} className="relative group w-full h-20 rounded-xl overflow-hidden border border-gray-200">
                                                        <img src={getCategoryImageUrl(imgUrl)} alt={`Upload ${idx + 1}`} className="w-full h-full object-cover" />
                                                        <button
                                                            onClick={() => removeImage(idx)}
                                                            className="absolute top-1 right-1 p-1 bg-white/90 hover:bg-red-50 text-red-500 rounded opacity-0 group-hover:opacity-100 transition-all shadow-sm"
                                                        >
                                                            <FiX size={12} />
                                                        </button>
                                                    </div>
                                                ))}
                                                <label className="w-full h-20 border-2 border-dashed border-gray-300 hover:border-amber-400 hover:bg-amber-50/50 rounded-xl cursor-pointer flex flex-col items-center justify-center transition-all">
                                                    <FiPlus className="text-lg text-amber-600 mb-0.5" />
                                                    <span className="text-[10px] font-bold text-gray-500">Add More</span>
                                                    <input type="file" accept="image/png,image/jpeg" multiple onChange={handleImageUpload} className="hidden" />
                                                </label>
                                            </div>
                                        ) : (
                                            <label className="relative border-2 border-dashed border-gray-300 bg-gray-50 hover:bg-amber-50/50 hover:border-amber-400 rounded-xl overflow-hidden transition-all cursor-pointer flex flex-col items-center justify-center p-6 text-center min-h-[100px]">
                                                <input type="file" accept="image/png,image/jpeg" multiple onChange={handleImageUpload} className="hidden" />
                                                <div className="w-8 h-8 bg-white shadow-sm rounded-full flex items-center justify-center mb-2 text-amber-600">
                                                    <FiUploadCloud size={16} />
                                                </div>
                                                <p className="text-xs font-bold text-slate-700">Upload gold jewellery category images</p>
                                                <p className="text-[10px] text-gray-500 mt-0.5 font-medium">PNG, JPG up to 5MB</p>
                                            </label>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="p-5 border-t border-gray-100 flex items-center justify-end gap-3 bg-gray-50/80 shrink-0">
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="px-5 py-2.5 text-sm font-bold text-gray-600 hover:text-slate-800 hover:bg-gray-200 rounded-xl transition-all"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleSaveCategory}
                                disabled={!formData.name}
                                className="px-6 py-2.5 bg-[#003B3B] hover:bg-[#008577] text-white disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold rounded-xl transition-all shadow-md active:scale-95 flex items-center gap-2"
                            >
                                {isEditing ? 'Update Category' : 'Save Category'}
                            </button>
                        </div>
                    </div>
                </div>
            , document.body)}
        </div>
    );
};

export default Category;
